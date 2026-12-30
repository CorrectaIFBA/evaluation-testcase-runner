/*
 * Records what a sandboxed program tried to do and was refused.
 *
 *   runner-audit watch <socket>                    outside the box, as root
 *   runner-audit exec <socket> <program> [args]    inside the box, started by isolate
 *
 * "exec" installs a seccomp filter that reports some system calls (SECCOMP_RET_USER_NOTIF), waits
 * until "watch" has taken the filter's listener, closes its own copy and becomes the program.
 * The program cannot remove the filter or reach the listener.
 *
 * "watch" answers every report. Process, network and file calls continue: isolate and the kernel
 * refuse them exactly as without this file, which only observes. Privileged calls (mount, ptrace,
 * ...) are refused here with EPERM. When the program ends, it prints one JSON object:
 *
 *   {"attached":true,"exec_error":0,"attempts":[{"kind":"network","syscall":"connect",
 *     "target":"203.0.113.10:443","reason":"no network","count":2}]}
 *
 * Reporting every write would be slow, so the storage limits are noticed from their effect: the box
 * has no space or no file left, or a file is exactly as large as one may be. This is checked before
 * the calls that free space, every 50 ms and at the end.
 *
 * attached is false when the program never started. If "watch" dies, the reported calls fail with
 * ENOSYS: nothing gets through because of it.
 *
 * The program's memory is read after it made the call and it could change it meanwhile. That can
 * falsify a target in the log, never what the kernel allows.
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <ftw.h>
#include <grp.h>
#include <linux/openat2.h>
#include <linux/seccomp.h>
#include <poll.h>
#include <seccomp.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/syscall.h>
#include <sys/un.h>
#include <unistd.h>

enum { SPACE_CHECK_MS = 50, MAX_SCANNED = 20000, MAX_ATTEMPTS = 32, MAX_TARGET = 200, MAX_PATH = 4096 };

static void die(const char *what) {
    fprintf(stderr, "runner-audit: %s: %s\n", what, strerror(errno));
    exit(126);
}

/* === Inside the box === */

static const int PROCESS_CALLS[] = { SCMP_SYS(clone), SCMP_SYS(clone3), SCMP_SYS(fork), SCMP_SYS(vfork) };
static const int FILE_CALLS[] = { SCMP_SYS(open), SCMP_SYS(openat), SCMP_SYS(openat2), SCMP_SYS(creat) };
static const int FREEING_CALLS[] = {
    SCMP_SYS(unlink), SCMP_SYS(unlinkat), SCMP_SYS(rename), SCMP_SYS(renameat), SCMP_SYS(renameat2),
    SCMP_SYS(truncate), SCMP_SYS(ftruncate),
};
static const int DIRECTORY_CALLS[] = { SCMP_SYS(chdir), SCMP_SYS(fchdir) };
static const int NETWORK_CALLS[] = { SCMP_SYS(connect), SCMP_SYS(sendmsg), SCMP_SYS(sendmmsg) };
static const int PRIVILEGED_CALLS[] = {
    SCMP_SYS(mount), SCMP_SYS(umount2), SCMP_SYS(pivot_root), SCMP_SYS(chroot), SCMP_SYS(ptrace),
    SCMP_SYS(unshare), SCMP_SYS(setns), SCMP_SYS(bpf), SCMP_SYS(perf_event_open), SCMP_SYS(init_module),
    SCMP_SYS(finit_module), SCMP_SYS(delete_module), SCMP_SYS(kexec_load), SCMP_SYS(reboot),
    SCMP_SYS(open_by_handle_at),
};
#define COUNT(array) (sizeof(array) / sizeof *(array))

static void notify(scmp_filter_ctx filter, int call, unsigned conditions, struct scmp_arg_cmp condition) {
    int error = seccomp_rule_add_array(filter, SCMP_ACT_NOTIFY, call, conditions, &condition);

    if (error < 0) {
        errno = -error;
        die("seccomp_rule_add");
    }
}

static int install_filter(void) {
    /* Only the native architecture: a 32-bit system call would escape the report, so it kills the program. */
    scmp_filter_ctx filter = seccomp_init(SCMP_ACT_ALLOW);
    struct scmp_arg_cmp none = { 0 };
    int error;

    if (!filter) die("seccomp_init");
    for (size_t i = 0; i < COUNT(PROCESS_CALLS); i++) notify(filter, PROCESS_CALLS[i], 0, none);
    for (size_t i = 0; i < COUNT(FILE_CALLS); i++) notify(filter, FILE_CALLS[i], 0, none);
    for (size_t i = 0; i < COUNT(FREEING_CALLS); i++) notify(filter, FREEING_CALLS[i], 0, none);
    for (size_t i = 0; i < COUNT(DIRECTORY_CALLS); i++) notify(filter, DIRECTORY_CALLS[i], 0, none);
    for (size_t i = 0; i < COUNT(NETWORK_CALLS); i++) notify(filter, NETWORK_CALLS[i], 0, none);
    for (size_t i = 0; i < COUNT(PRIVILEGED_CALLS); i++) notify(filter, PRIVILEGED_CALLS[i], 0, none);
    notify(filter, SCMP_SYS(sendto), 1, SCMP_A4_64(SCMP_CMP_NE, 0));
    notify(filter, SCMP_SYS(setuid), 1, SCMP_A0_32(SCMP_CMP_EQ, 0));
    notify(filter, SCMP_SYS(setgid), 1, SCMP_A0_32(SCMP_CMP_EQ, 0));
    notify(filter, SCMP_SYS(setreuid), 1, SCMP_A1_32(SCMP_CMP_EQ, 0));
    notify(filter, SCMP_SYS(setresuid), 1, SCMP_A1_32(SCMP_CMP_EQ, 0));
    /* Device nodes only: programs may create FIFOs in their own directory. */
    notify(filter, SCMP_SYS(mknod), 1, SCMP_A1_32(SCMP_CMP_MASKED_EQ, S_IFMT, S_IFCHR));
    notify(filter, SCMP_SYS(mknod), 1, SCMP_A1_32(SCMP_CMP_MASKED_EQ, S_IFMT, S_IFBLK));
    notify(filter, SCMP_SYS(mknodat), 1, SCMP_A2_32(SCMP_CMP_MASKED_EQ, S_IFMT, S_IFCHR));
    notify(filter, SCMP_SYS(mknodat), 1, SCMP_A2_32(SCMP_CMP_MASKED_EQ, S_IFMT, S_IFBLK));

    if ((error = seccomp_load(filter)) < 0) {
        errno = -error;
        die("seccomp_load");
    }

    int listener = seccomp_notify_fd(filter);

    if (listener < 0) die("seccomp_notify_fd");
    seccomp_release(filter);

    return listener;
}

static struct sockaddr_un address_of(const char *path) {
    struct sockaddr_un address = { .sun_family = AF_UNIX };

    if (strlen(path) >= sizeof address.sun_path) {
        errno = ENAMETOOLONG;
        die(path);
    }
    strcpy(address.sun_path, path);

    return address;
}

static int run_program(const char *socket_path, char **command) {
    struct sockaddr_un address = address_of(socket_path);
    int channel = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);

    if (channel < 0 || connect(channel, (struct sockaddr *) &address, sizeof address) < 0) die("connect");

    int listener = install_filter();
    char taken;

    /* Only read, write and close from here to execv: sending the listener itself would need sendmsg, which is reported. */
    if (write(channel, &listener, sizeof listener) != sizeof listener || read(channel, &taken, 1) != 1) die("handshake");
    close(listener);
    execv(command[0], command);

    int error = errno; /* The channel closes on a successful execv, so this only arrives on failure. */

    if (write(channel, &error, sizeof error) < 0) return 126;

    return 127;
}

/* === Outside the box === */

struct attempt {
    const char *kind, *reason;
    char syscall[32], target[MAX_TARGET + 1];
    unsigned long count;
};

static struct attempt attempts[MAX_ATTEMPTS];
static int attempt_count = 0;
static unsigned long unlisted = 0;
static uid_t box_uid;
static gid_t box_gid;
static bool left_directory = false; /* The program called chdir: a plain file name may be outside /box. */
static volatile sig_atomic_t stopped = 0;

static void stop(int signal_number) {
    (void) signal_number;
    stopped = 1;
}

/* The target comes from the program: only plain printable ASCII reaches the log. */
static void record(const char *kind, const char *call, const char *target, const char *reason) {
    char clean[MAX_TARGET + 1];
    size_t length = 0;

    for (; target[length] && length < MAX_TARGET; length++) {
        char c = target[length];

        clean[length] = c > ' ' && c < 127 && c != '"' && c != '\\' ? c : '?';
    }
    clean[length] = '\0';

    for (int i = 0; i < attempt_count; i++)
        if (!strcmp(attempts[i].kind, kind) && !strcmp(attempts[i].syscall, call) && !strcmp(attempts[i].target, clean) && !strcmp(attempts[i].reason, reason)) {
            attempts[i].count++;
            return;
        }
    if (attempt_count == MAX_ATTEMPTS) {
        unlisted++;
        return;
    }

    struct attempt *new = &attempts[attempt_count++];

    new->kind = kind;
    new->reason = reason;
    new->count = 1;
    snprintf(new->syscall, sizeof new->syscall, "%s", call);
    memcpy(new->target, clean, length + 1);
}

static void report(bool attached, int exec_error) {
    printf("{\"attached\":%s,\"exec_error\":%d,\"unlisted\":%lu,\"attempts\":[", attached ? "true" : "false", exec_error, unlisted);
    for (int i = 0; i < attempt_count; i++)
        printf("%s{\"kind\":\"%s\",\"syscall\":\"%s\",\"target\":\"%s\",\"reason\":\"%s\",\"count\":%lu}", i ? "," : "", attempts[i].kind,
               attempts[i].syscall, attempts[i].target, attempts[i].reason, attempts[i].count);
    puts("]}");
    fflush(stdout);
}

/*
 * Through /proc: the guest kernel of Kata is built without process_vm_readv. The file stays open
 * between calls, because programs that open many files wait for us every time. It belongs to one
 * process image, so it is opened again when the process changes or a read fails (after an exec).
 */
static bool read_memory(pid_t pid, uint64_t address, void *buffer, size_t size) {
    static int memory = -1;
    static pid_t owner = 0;
    char name[64];

    if (!address) return false;
    if (memory >= 0 && owner == pid && pread(memory, buffer, size, (off_t) address) == (ssize_t) size) return true;
    if (memory >= 0) close(memory);
    snprintf(name, sizeof name, "/proc/%d/mem", pid);
    memory = open(name, O_RDONLY | O_CLOEXEC);
    owner = pid;

    return memory >= 0 && pread(memory, buffer, size, (off_t) address) == (ssize_t) size;
}

/* Reads page by page, so a string near the end of a mapping is not lost. */
static bool read_string(pid_t pid, uint64_t address, char *buffer, size_t size) {
    size_t length = 0;

    while (address && length < size - 1) {
        size_t chunk = 4096 - (address + length) % 4096;

        if (chunk > size - 1 - length) chunk = size - 1 - length;
        if (!read_memory(pid, address + length, buffer + length, chunk)) return false;

        char *end = memchr(buffer + length, '\0', chunk);

        if (end) return true;
        length += chunk;
    }

    return false;
}

/* --- Network --- */

static void network_attempt(pid_t pid, const char *call, uint64_t address, uint64_t length) {
    union {
        struct sockaddr any;
        struct sockaddr_in v4;
        struct sockaddr_in6 v6;
    } target = { 0 };
    char ip[INET6_ADDRSTRLEN], text[INET6_ADDRSTRLEN + 16];

    if (length > sizeof target) length = sizeof target;
    if (length < sizeof target.v4 || !read_memory(pid, address, &target, length)) return;
    if (target.any.sa_family == AF_INET) {
        inet_ntop(AF_INET, &target.v4.sin_addr, ip, sizeof ip);
        snprintf(text, sizeof text, "%s:%d", ip, ntohs(target.v4.sin_port));
        /* Loopback works, but it is the box's own and empty. DNS falls back to it when there is no resolver. */
        record("network", call, text, ntohl(target.v4.sin_addr.s_addr) >> 24 == 127 ? "loopback of the box only" : "no network");
    } else if (target.any.sa_family == AF_INET6 && length >= sizeof target.v6 - sizeof target.v6.sin6_scope_id) {
        inet_ntop(AF_INET6, &target.v6.sin6_addr, ip, sizeof ip);
        snprintf(text, sizeof text, "[%s]:%d", ip, ntohs(target.v6.sin6_port));
        record("network", call, text, IN6_IS_ADDR_LOOPBACK(&target.v6.sin6_addr) ? "loopback of the box only" : "no network");
    }
}

static void message_attempt(pid_t pid, const char *call, uint64_t address) {
    struct msghdr message;

    /* sendmmsg takes an array of messages, each starting with a msghdr: the first one is enough. */
    if (read_memory(pid, address, &message, sizeof message) && message.msg_name)
        network_attempt(pid, call, (uintptr_t) message.msg_name, message.msg_namelen);
}

/* --- Files --- */

/* The path as the program sees it: links of /proc/<pid> are printed from our side of its chroot. */
static bool link_inside(pid_t pid, const char *link, char *buffer, size_t size) {
    char name[128], root[MAX_PATH], path[MAX_PATH];

    snprintf(name, sizeof name, "/proc/%d/root", pid);

    ssize_t root_length = readlink(name, root, sizeof root - 1);

    snprintf(name, sizeof name, "/proc/%d/%s", pid, link);

    ssize_t length = readlink(name, path, sizeof path - 1);

    if (root_length < 0 || length < 0) return false;
    root[root_length] = path[length] = '\0';
    if (root_length == 1) root_length = 0;
    if (strncmp(path, root, (size_t) root_length)) return false;
    snprintf(buffer, size, "%s", path[root_length] ? path + root_length : "/");

    return true;
}

/* Resolves ".", ".." and repeated slashes in an absolute path, in place. */
static void normalize(char *path) {
    char *out = path, *in = path;

    while (*in) {
        while (*in == '/') in++;

        size_t length = strcspn(in, "/");

        if (length == 2 && in[0] == '.' && in[1] == '.') {
            while (out > path && *--out != '/') {}
        } else if (length && !(length == 1 && in[0] == '.')) {
            *out++ = '/';
            memmove(out, in, length);
            out += length;
        }
        in += length;
    }
    if (out == path) *out++ = '/';
    *out = '\0';
}

static bool within(const char *path, const char *directory) {
    size_t length = strlen(directory);

    return !strncmp(path, directory, length) && (path[length] == '/' || !path[length]);
}

static long openat2_in(int root, const char *path) {
    struct open_how how = { .flags = O_PATH | O_CLOEXEC, .resolve = RESOLVE_IN_ROOT };

    return syscall(SYS_openat2, root, path[1] ? path + 1 : ".", &how, sizeof how);
}

/* 0 when the box user could open the path this way, otherwise the errno it meets. Never opens the file itself. */
static int refusal(int root, char *path, uint64_t flags) {
    int access = (flags & O_ACCMODE) == O_RDONLY ? R_OK : (flags & O_ACCMODE) == O_WRONLY ? W_OK : R_OK | W_OK;
    long file = openat2_in(root, path);
    int error = file < 0 ? errno : 0;

    if (flags & O_TRUNC) access |= W_OK;
    if (flags & O_PATH) access = F_OK;
    if (error == ENOENT && flags & O_CREAT) {
        char *slash = strrchr(path, '/'), parent[MAX_PATH * 2];

        snprintf(parent, sizeof parent, "%.*s", (int) (slash == path ? 1 : slash - path), path);
        file = openat2_in(root, parent);
        error = file < 0 ? errno : 0;
        access = W_OK | X_OK;
    }
    if (file < 0) return error;
    error = syscall(SYS_faccessat2, (int) file, "", access, AT_EMPTY_PATH | AT_EACCESS) < 0 ? errno : 0;
    close((int) file);

    return error;
}

static int open_inside(pid_t pid, const char *directory) {
    char path[96];

    snprintf(path, sizeof path, "/proc/%d/root%s", pid, directory);

    return open(path, O_PATH | O_DIRECTORY | O_CLOEXEC);
}

static bool absolute_path(pid_t pid, int directory, const char *given, char *path, size_t size) {
    char base[MAX_PATH], name[32];

    if (given[0] == '/') {
        snprintf(path, size, "%s", given);
    } else {
        if (directory == AT_FDCWD) snprintf(name, sizeof name, "cwd");
        else snprintf(name, sizeof name, "fd/%d", directory);
        if (!link_inside(pid, name, base, sizeof base)) return false;
        snprintf(path, size, "%s/%s", base, given);
    }
    normalize(path);

    return true;
}

/* --- Storage limits --- */

static int box_directory = -1; /* Everything the program may write is in the file system of this one. */
static uint64_t file_size_limit = 0;

static void check_space(void) {
    static bool full = false, crowded = false;
    struct statfs space;

    if (box_directory < 0 || fstatfs(box_directory, &space) < 0) return;
    if (!full && space.f_blocks && !space.f_bavail) {
        record("file", "write", "/box", "disk full");
        full = true;
    }
    if (!crowded && space.f_files && !space.f_ffree) {
        record("file", "create", "/box", "too many files");
        crowded = true;
    }
}

/*
 * Exactly the limit: larger files are the runner's own (program, input), which are not limited. All
 * of them share one line, under the first name seen, so that many files cannot fill the list.
 */
static void check_size(const struct stat *file, const char *path) {
    static char first[MAX_TARGET + 1] = "";

    if (!file_size_limit || !S_ISREG(file->st_mode) || (uint64_t) file->st_size != file_size_limit) return;
    if (!first[0]) snprintf(first, sizeof first, "%.*s", MAX_TARGET, path);
    record("file", "write", first, "reached file size limit");
}

/* A file about to be removed, replaced or cut. */
static void check_named_file(pid_t pid, int directory, uint64_t address) {
    char given[MAX_PATH], path[MAX_PATH * 2 + 2];
    struct stat file;

    if (!file_size_limit || !read_string(pid, address, given, sizeof given) || !given[0]) return;
    if (!absolute_path(pid, directory, given, path, sizeof path)) return;

    int root = open_inside(pid, "/");
    int found = root < 0 ? -1 : (int) openat2_in(root, path);

    if (found >= 0 && fstat(found, &file) == 0) check_size(&file, path);
    if (found >= 0) close(found);
    if (root >= 0) close(root);
}

static void check_open_file(pid_t pid, int descriptor) {
    char path[64];
    struct stat file;

    snprintf(path, sizeof path, "/proc/%d/fd/%d", pid, descriptor);
    if (stat(path, &file) == 0) check_size(&file, "(open file)");
}

static size_t scan_prefix;
static const char *scan_name;

static int scan_file(const char *path, const struct stat *file, int type, struct FTW *position) {
    static int scanned = 0;
    char shown[MAX_PATH * 2];

    (void) position;
    if (type == FTW_F) {
        snprintf(shown, sizeof shown, "%s%s", scan_name, path + scan_prefix);
        check_size(file, shown);
    }

    return ++scanned >= MAX_SCANNED;
}

/* What the program left behind: our descriptor keeps the directory readable after it ended. */
static void scan(int directory, const char *name) {
    char path[64];

    if (directory < 0) return;
    scan_prefix = (size_t) snprintf(path, sizeof path, "/proc/self/fd/%d/.", directory);
    scan_name = name;
    nftw(path, scan_file, 16, FTW_PHYS);
}

/* --- Files the program opens --- */

static void file_attempt(pid_t pid, const char *call, int directory, uint64_t address, uint64_t flags) {
    char given[MAX_PATH], path[MAX_PATH * 2 + 2];

    if (flags & O_TRUNC) {
        check_space();
        check_named_file(pid, directory, address);
    }
    if (!read_string(pid, address, given, sizeof given) || !given[0]) return;
    /* The common case, a file name in the program's own directory: answered at once. */
    if (directory == AT_FDCWD && !left_directory && given[0] != '/' && !strstr(given, "..")) return;
    if (!absolute_path(pid, directory, given, path, sizeof path)) return;
    /* /proc/self would be us here. The dynamic linker always looks for its cache, which the box does not have. */
    if (within(path, "/proc/self") || within(path, "/proc/thread-self") || !strcmp(path, "/etc/ld.so.cache")) return;

    int root = open_inside(pid, "/");

    if (root < 0) return;
    /* As the box user, so permissions are checked for it and not for root. */
    if (seteuid(box_uid) < 0) die("seteuid");

    int error = refusal(root, path, flags);

    if (seteuid(0) < 0) die("seteuid");
    close(root);
    if (!error) return;
    /*
     * A missing file in the program's own directories is an ordinary mistake, and in the system ones
     * it is the dynamic linker trying its library paths: neither is an attempt to get out.
     */
    static const char *const ordinary[] = { "/box", "/tmp", "/dev/shm", "/lib", "/lib64", "/usr", "/bin" };

    for (size_t i = 0; error == ENOENT && i < COUNT(ordinary); i++)
        if (within(path, ordinary[i])) return;
    record("file", call, path, error == ENOENT ? "not in the box" : error == EROFS ? "read-only" : "no permission");
}

/* --- Reports --- */

static bool one_of(int call, const int *list, size_t size) {
    for (size_t i = 0; i < size; i++)
        if (list[i] == call) return true;

    return false;
}

/* Returns the errno to refuse the call with, or 0 to let the kernel go on with it. */
static int handle(const struct seccomp_notif *request) {
    const __u64 *args = request->data.args;
    pid_t pid = (pid_t) request->pid;
    int call = request->data.nr;
    char *name = seccomp_syscall_resolve_num_arch(request->data.arch, call);
    const char *label = name ? name : "unknown";
    int refused = 0;

    if (one_of(call, PROCESS_CALLS, COUNT(PROCESS_CALLS))) {
        record("process", label, "", "process limit");
    } else if (call == SCMP_SYS(open)) {
        file_attempt(pid, label, AT_FDCWD, args[0], args[1]);
    } else if (call == SCMP_SYS(creat)) {
        file_attempt(pid, label, AT_FDCWD, args[0], O_CREAT | O_WRONLY | O_TRUNC);
    } else if (call == SCMP_SYS(openat)) {
        file_attempt(pid, label, (int) args[0], args[1], args[2]);
    } else if (call == SCMP_SYS(openat2)) {
        struct open_how how;

        if (read_memory(pid, args[2], &how, sizeof how)) file_attempt(pid, label, (int) args[0], args[1], how.flags);
    } else if (one_of(call, FREEING_CALLS, COUNT(FREEING_CALLS))) {
        check_space();
        if (call == SCMP_SYS(ftruncate)) check_open_file(pid, (int) args[0]);
        else if (call == SCMP_SYS(unlink) || call == SCMP_SYS(truncate)) check_named_file(pid, AT_FDCWD, args[0]);
        else if (call == SCMP_SYS(unlinkat)) check_named_file(pid, (int) args[0], args[1]);
        else if (call == SCMP_SYS(rename)) check_named_file(pid, AT_FDCWD, args[1]);
        else check_named_file(pid, (int) args[2], args[3]);
    } else if (one_of(call, DIRECTORY_CALLS, COUNT(DIRECTORY_CALLS))) {
        left_directory = true;
    } else if (call == SCMP_SYS(connect)) {
        network_attempt(pid, label, args[1], args[2]);
    } else if (call == SCMP_SYS(sendto)) {
        network_attempt(pid, label, args[4], args[5]);
    } else if (call == SCMP_SYS(sendmsg) || call == SCMP_SYS(sendmmsg)) {
        message_attempt(pid, label, args[1]);
    } else {
        record("privilege", label, "", "not permitted");
        refused = EPERM;
    }
    free(name);

    return refused;
}

static int watch(const char *socket_path) {
    struct sockaddr_un address = address_of(socket_path);
    struct sigaction action = { .sa_handler = stop }; /* No SA_RESTART: a signal ends accept, read and poll. */
    int server = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);

    sigaction(SIGTERM, &action, NULL);
    unlink(socket_path);
    if (server < 0 || bind(server, (struct sockaddr *) &address, sizeof address) < 0 || chmod(socket_path, 0666) < 0 || listen(server, 1) < 0) die("listen");
    puts("READY");
    fflush(stdout);

    /* One client only, isolate's child, before any untrusted code runs. */
    int channel = accept4(server, NULL, NULL, SOCK_CLOEXEC);

    close(server);
    unlink(socket_path);
    if (channel < 0) {
        report(false, 0);
        return 0;
    }

    struct ucred peer;
    socklen_t size = sizeof peer;
    int remote = -1;

    if (getsockopt(channel, SOL_SOCKET, SO_PEERCRED, &peer, &size) < 0) die("SO_PEERCRED");
    if (read(channel, &remote, sizeof remote) != sizeof remote) {
        report(false, 0);
        return 0;
    }
    box_uid = peer.uid;
    box_gid = peer.gid;

    int process = (int) syscall(SYS_pidfd_open, peer.pid, 0);
    int listener = process < 0 ? -1 : (int) syscall(SYS_pidfd_getfd, process, remote, 0);

    if (listener < 0) die("pidfd_getfd");
    close(process);
    if (setgroups(0, NULL) < 0 || setegid(box_gid) < 0) die("setegid");

    struct rlimit limit;
    int temporary = open_inside(peer.pid, "/tmp"), shared = open_inside(peer.pid, "/dev/shm");

    box_directory = open_inside(peer.pid, "/box");
    if (prlimit(peer.pid, RLIMIT_FSIZE, NULL, &limit) == 0 && limit.rlim_cur != RLIM_INFINITY) file_size_limit = limit.rlim_cur;
    if (write(channel, "", 1) != 1) die("handshake");

    struct seccomp_notif *request;
    struct seccomp_notif_resp *response;
    struct pollfd ready[2] = { { .fd = listener, .events = POLLIN }, { .fd = channel, .events = POLLIN } };
    int exec_error = 0;

    if (seccomp_notify_alloc(&request, &response) != 0) die("seccomp_notify_alloc");
    /* The program sleeps while we answer, so both may as well share a CPU: much faster in a VM. Older kernels refuse, harmlessly. */
    ioctl(listener, SECCOMP_IOCTL_NOTIF_SET_FLAGS, SECCOMP_USER_NOTIF_FD_SYNC_WAKE_UP);
    while (!stopped) {
        int events = poll(ready, 2, SPACE_CHECK_MS);

        if (events == 0) check_space();
        if (events <= 0) continue;
        if (ready[1].revents) {
            /* End of file: execv worked. Anything else is its errno. */
            if (read(channel, &exec_error, sizeof exec_error) != sizeof exec_error) exec_error = 0;
            ready[1].fd = -1;
        }
        if (ready[0].revents & POLLIN) {
            memset(request, 0, sizeof *request);
            if (seccomp_notify_receive(listener, request) != 0) continue; /* Killed before we read it. */

            int refused = handle(request);

            memset(response, 0, sizeof *response);
            response->id = request->id;
            response->error = -refused;
            response->flags = refused ? 0 : SECCOMP_USER_NOTIF_FLAG_CONTINUE;
            seccomp_notify_respond(listener, response); /* Fails when it was killed meanwhile: nothing to do. */
        } else if (ready[0].revents) {
            break; /* No process uses the filter any more. */
        }
    }
    check_space();
    scan(box_directory, "/box");
    scan(temporary, "/tmp");
    scan(shared, "/dev/shm");
    /* A short program can end before its start was noted above. */
    if (ready[1].fd != -1 && poll(&ready[1], 1, 0) == 1) {
        if (read(channel, &exec_error, sizeof exec_error) != sizeof exec_error) exec_error = 0;
        ready[1].fd = -1;
    }
    report(ready[1].fd == -1 && !exec_error, exec_error);

    return 0;
}

int main(int argc, char **argv) {
    if (argc == 3 && !strcmp(argv[1], "watch")) return watch(argv[2]);
    if (argc >= 4 && !strcmp(argv[1], "exec")) return run_program(argv[2], argv + 3);
    fprintf(stderr, "usage: runner-audit watch <socket> | exec <socket> <program> [args]\n");

    return 2;
}
