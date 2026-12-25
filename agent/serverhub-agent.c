/*
 * ServerHub Ultra-Lightweight Remote Telemetry Agent (Linux)
 * Zero external dependencies. Compiles to ~40 KB, runs in ~2 MB RAM.
 *
 * Build:
 *   gcc -O2 -Wall -Wextra -s -o serverhub-agent serverhub-agent.c
 *
 * Run:
 *   SERVERHUB_AGENT_TOKEN="your-secret" ./serverhub-agent --port 9109
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <netinet/in.h>
#include <pwd.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/time.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#define AGENT_VERSION "1.0.0"
#define MAX_REQ_BYTES 8192
#define MAX_PROCS 512
#define TOP_PROCS 40
#define MAX_PORTS 128
#define MAX_INODES 512

typedef struct {
  char *data;
  size_t len;
  size_t cap;
} StrBuf;

typedef struct {
  int pid;
  char name[64];
  char state;
  char user[32];
  unsigned long long rss_bytes;
  unsigned long long ticks;
  double cpu_pct;
} ProcEntry;

typedef struct {
  unsigned long inode;
  int pid;
  char name[64];
} SocketOwner;

typedef struct {
  int port;
  char addr[64];
  char proto[8];
  int pid;
  char process[64];
} PortEntry;

typedef struct {
  unsigned long long total;
  unsigned long long idle;
  int valid;
} CpuSample;

static CpuSample g_prev_cpu = {0, 0, 0};
static char g_token[512] = "";
static int g_port = 9109;
static char g_bind_host[128] = "0.0.0.0";
static volatile sig_atomic_t g_running = 1;

static void handle_sig(int sig) {
  (void)sig;
  g_running = 0;
}

static void sb_init(StrBuf *b, size_t cap) {
  b->cap = cap > 256 ? cap : 256;
  b->len = 0;
  b->data = (char *)malloc(b->cap);
  if (b->data) b->data[0] = '\0';
}

static void sb_free(StrBuf *b) {
  free(b->data);
  b->data = NULL;
  b->len = 0;
  b->cap = 0;
}

static int sb_reserve(StrBuf *b, size_t extra) {
  if (!b->data) return 0;
  if (b->len + extra + 1 <= b->cap) return 1;
  if (b->len + extra + 1 > 512 * 1024) return 0; /* 512 KB hard cap */
  size_t ncap = b->cap;
  while (ncap < b->len + extra + 1) ncap *= 2;
  if (ncap > 512 * 1024) ncap = 512 * 1024;
  char *nd = (char *)realloc(b->data, ncap);
  if (!nd) return 0;
  b->data = nd;
  b->cap = ncap;
  return 1;
}

static void sb_append(StrBuf *b, const char *s) {
  size_t n = strlen(s);
  if (!sb_reserve(b, n)) return;
  memcpy(b->data + b->len, s, n);
  b->len += n;
  b->data[b->len] = '\0';
}

static void sb_printf(StrBuf *b, const char *fmt, ...) {
  char tmp[1024];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(tmp, sizeof(tmp), fmt, ap);
  va_end(ap);
  if (n <= 0) return;
  size_t len = (size_t)n < sizeof(tmp) ? (size_t)n : sizeof(tmp) - 1;
  if (!sb_reserve(b, len)) return;
  memcpy(b->data + b->len, tmp, len);
  b->len += len;
  b->data[b->len] = '\0';
}

static void sb_json_str(StrBuf *b, const char *s) {
  sb_append(b, "\"");
  for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
    unsigned char c = *p;
    if (c == '"') sb_append(b, "\\\"");
    else if (c == '\\') sb_append(b, "\\\\");
    else if (c == '\b') sb_append(b, "\\b");
    else if (c == '\f') sb_append(b, "\\f");
    else if (c == '\n') sb_append(b, "\\n");
    else if (c == '\r') sb_append(b, "\\r");
    else if (c == '\t') sb_append(b, "\\t");
    else if (c < 0x20) sb_printf(b, "\\u%04x", c);
    else {
      char ch[2] = {(char)c, '\0'};
      sb_append(b, ch);
    }
  }
  sb_append(b, "\"");
}

static int const_time_eq(const char *a, const char *b) {
  size_t la = strlen(a);
  size_t lb = strlen(b);
  size_t max = la > lb ? la : lb;
  unsigned char diff = (unsigned char)(la != lb);
  for (size_t i = 0; i < max; i++) {
    unsigned char ca = i < la ? (unsigned char)a[i] : 0;
    unsigned char cb = i < lb ? (unsigned char)b[i] : 0;
    diff |= (unsigned char)(ca ^ cb);
  }
  return diff == 0;
}

static int read_first_line(const char *path, char *out, size_t cap) {
  FILE *f = fopen(path, "r");
  if (!f) return 0;
  int ok = fgets(out, (int)cap, f) != NULL;
  fclose(f);
  if (ok) {
    size_t n = strlen(out);
    while (n > 0 && (out[n - 1] == '\n' || out[n - 1] == '\r')) out[--n] = '\0';
  }
  return ok;
}

static unsigned long long read_self_rss_bytes(void) {
  FILE *f = fopen("/proc/self/status", "r");
  if (!f) return 0;
  char line[256];
  unsigned long long kb = 0;
  while (fgets(line, sizeof(line), f)) {
    if (strncmp(line, "VmRSS:", 6) == 0) {
      sscanf(line + 6, "%llu", &kb);
      break;
    }
  }
  fclose(f);
  return kb * 1024ULL;
}

static void read_os_pretty_name(char *out, size_t cap) {
  struct utsname u;
  if (uname(&u) == 0) {
    snprintf(out, cap, "%.64s %.64s", u.sysname, u.release);
  } else {
    snprintf(out, cap, "Linux");
  }
  FILE *f = fopen("/etc/os-release", "r");
  if (!f) return;
  char line[256];
  while (fgets(line, sizeof(line), f)) {
    if (strncmp(line, "PRETTY_NAME=", 12) == 0) {
      char *val = line + 12;
      size_t n = strlen(val);
      while (n > 0 && (val[n - 1] == '\n' || val[n - 1] == '\r')) val[--n] = '\0';
      if (n >= 2 && val[0] == '"' && val[n - 1] == '"') {
        val[n - 1] = '\0';
        val++;
      }
      if (*val && cap > 1) {
        strncpy(out, val, cap - 1);
        out[cap - 1] = '\0';
      }
      break;
    }
  }
  fclose(f);
}

static CpuSample read_cpu_sample(void) {
  CpuSample s = {0, 0, 0};
  char line[512];
  if (!read_first_line("/proc/stat", line, sizeof(line))) return s;
  unsigned long long user = 0, nice = 0, sys = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0;
  int matched = sscanf(line, "cpu %llu %llu %llu %llu %llu %llu %llu %llu",
                       &user, &nice, &sys, &idle, &iowait, &irq, &softirq, &steal);
  if (matched < 4) return s;
  s.idle = idle + iowait;
  s.total = user + nice + sys + idle + iowait + irq + softirq + steal;
  s.valid = 1;
  return s;
}

static double get_cpu_usage_pct(void) {
  CpuSample cur = read_cpu_sample();
  if (!cur.valid) return 0.0;
  if (!g_prev_cpu.valid) {
    g_prev_cpu = cur;
    usleep(80000);
    cur = read_cpu_sample();
    if (!cur.valid) return 0.0;
  }
  unsigned long long dt = cur.total > g_prev_cpu.total ? (cur.total - g_prev_cpu.total) : 0;
  unsigned long long di = cur.idle > g_prev_cpu.idle ? (cur.idle - g_prev_cpu.idle) : 0;
  g_prev_cpu = cur;
  if (dt == 0) return 0.0;
  double pct = (double)(dt - di) * 100.0 / (double)dt;
  if (pct < 0.0) pct = 0.0;
  if (pct > 100.0) pct = 100.0;
  return pct;
}

static double read_uptime_sec(void) {
  char line[128];
  if (!read_first_line("/proc/uptime", line, sizeof(line))) return 0.0;
  double up = 0.0;
  sscanf(line, "%lf", &up);
  return up;
}

static void read_load_avg(double *l1, double *l5, double *l15) {
  *l1 = *l5 = *l15 = 0.0;
  char line[128];
  if (!read_first_line("/proc/loadavg", line, sizeof(line))) return;
  sscanf(line, "%lf %lf %lf", l1, l5, l15);
}

static void read_memory_info(
    unsigned long long *mem_total, unsigned long long *mem_avail,
    unsigned long long *swap_total, unsigned long long *swap_free) {
  *mem_total = *mem_avail = *swap_total = *swap_free = 0;
  unsigned long long mem_free = 0, buffers = 0, cached = 0;
  int has_avail = 0;
  FILE *f = fopen("/proc/meminfo", "r");
  if (!f) return;
  char line[256];
  while (fgets(line, sizeof(line), f)) {
    unsigned long long v = 0;
    if (sscanf(line, "MemTotal: %llu kB", &v) == 1) *mem_total = v * 1024ULL;
    else if (sscanf(line, "MemAvailable: %llu kB", &v) == 1) { *mem_avail = v * 1024ULL; has_avail = 1; }
    else if (sscanf(line, "MemFree: %llu kB", &v) == 1) mem_free = v * 1024ULL;
    else if (sscanf(line, "Buffers: %llu kB", &v) == 1) buffers = v * 1024ULL;
    else if (sscanf(line, "Cached: %llu kB", &v) == 1) cached = v * 1024ULL;
    else if (sscanf(line, "SwapTotal: %llu kB", &v) == 1) *swap_total = v * 1024ULL;
    else if (sscanf(line, "SwapFree: %llu kB", &v) == 1) *swap_free = v * 1024ULL;
  }
  fclose(f);
  if (!has_avail) {
    *mem_avail = mem_free + buffers + cached;
  }
}

static void read_net_totals(unsigned long long *rx_total, unsigned long long *tx_total) {
  *rx_total = *tx_total = 0;
  FILE *f = fopen("/proc/net/dev", "r");
  if (!f) return;
  char line[512];
  int lineno = 0;
  while (fgets(line, sizeof(line), f)) {
    lineno++;
    if (lineno <= 2) continue;
    char *colon = strchr(line, ':');
    if (!colon) continue;
    *colon = '\0';
    char *iface = line;
    while (*iface == ' ' || *iface == '\t') iface++;
    if (strcmp(iface, "lo") == 0) continue;
    unsigned long long rx = 0, tx = 0, d = 0;
    if (sscanf(colon + 1, "%llu %llu %llu %llu %llu %llu %llu %llu %llu",
               &rx, &d, &d, &d, &d, &d, &d, &d, &tx) == 9) {
      *rx_total += rx;
      *tx_total += tx;
    }
  }
  fclose(f);
}

static int cmp_proc_rss(const void *a, const void *b) {
  const ProcEntry *pa = (const ProcEntry *)a;
  const ProcEntry *pb = (const ProcEntry *)b;
  if (pb->rss_bytes > pa->rss_bytes) return 1;
  if (pb->rss_bytes < pa->rss_bytes) return -1;
  return 0;
}

static int cmp_port(const void *a, const void *b) {
  const PortEntry *pa = (const PortEntry *)a;
  const PortEntry *pb = (const PortEntry *)b;
  if (pa->port != pb->port) return pa->port - pb->port;
  return strcmp(pa->proto, pb->proto);
}

static void collect_socket_owners(SocketOwner *owners, int *count, int max_count) {
  *count = 0;
  DIR *proc = opendir("/proc");
  if (!proc) return;
  struct dirent *de;
  while ((de = readdir(proc)) != NULL && *count < max_count) {
    if (!isdigit((unsigned char)de->d_name[0])) continue;
    int pid = atoi(de->d_name);
    if (pid <= 0) continue;

    char comm[64] = "";
    char path[256];
    snprintf(path, sizeof(path), "/proc/%d/comm", pid);
    read_first_line(path, comm, sizeof(comm));

    char fddir[256];
    snprintf(fddir, sizeof(fddir), "/proc/%d/fd", pid);
    DIR *fd = opendir(fddir);
    if (!fd) continue;
    struct dirent *fde;
    while ((fde = readdir(fd)) != NULL && *count < max_count) {
      if (fde->d_name[0] == '.') continue;
      char linkpath[520];
      char target[128];
      snprintf(linkpath, sizeof(linkpath), "%.255s/%.255s", fddir, fde->d_name);
      ssize_t len = readlink(linkpath, target, sizeof(target) - 1);
      if (len <= 0) continue;
      target[len] = '\0';
      if (strncmp(target, "socket:[", 8) == 0) {
        unsigned long inode = strtoul(target + 8, NULL, 10);
        if (inode > 0) {
          owners[*count].inode = inode;
          owners[*count].pid = pid;
          snprintf(owners[*count].name, sizeof(owners[*count].name), "%s", comm);
          (*count)++;
        }
      }
    }
    closedir(fd);
  }
  closedir(proc);
}

static const SocketOwner *find_socket_owner(const SocketOwner *owners, int count, unsigned long inode) {
  for (int i = 0; i < count; i++) {
    if (owners[i].inode == inode) return &owners[i];
  }
  return NULL;
}

static void parse_tcp_file(
    const char *path, const char *proto, int is_v6,
    const SocketOwner *owners, int owner_count,
    PortEntry *ports, int *port_count, int max_ports) {
  FILE *f = fopen(path, "r");
  if (!f) return;
  char line[512];
  int first = 1;
  while (fgets(line, sizeof(line), f) && *port_count < max_ports) {
    if (first) { first = 0; continue; }
    char local_hex[128] = "";
    char state_hex[16] = "";
    unsigned long inode = 0;
    unsigned int sl = 0;
    char rem_hex[128] = "";
    char txrx[64] = "";
    char trtm[64] = "";
    char retrnsmt[32] = "";
    unsigned int uid = 0, timeout = 0;
    if (sscanf(line, "%u: %127s %127s %15s %63s %63s %31s %u %u %lu",
               &sl, local_hex, rem_hex, state_hex, txrx, trtm, retrnsmt, &uid, &timeout, &inode) < 10) {
      continue;
    }
    /* 0A = TCP_LISTEN */
    if (strcmp(state_hex, "0A") != 0) continue;
    char *colon = strchr(local_hex, ':');
    if (!colon) continue;
    *colon = '\0';
    int port = (int)strtol(colon + 1, NULL, 16);
    if (port <= 0) continue;

    /* Format address */
    char addr[64] = "0.0.0.0";
    if (!is_v6 && strlen(local_hex) == 8) {
      unsigned int ip = (unsigned int)strtoul(local_hex, NULL, 16);
      struct in_addr in;
      in.s_addr = ip;
      const char *res = inet_ntop(AF_INET, &in, addr, sizeof(addr));
      if (!res) snprintf(addr, sizeof(addr), "0.0.0.0");
    } else if (is_v6) {
      if (strcmp(local_hex, "00000000000000000000000000000000") == 0) {
        snprintf(addr, sizeof(addr), "::");
      } else if (strcmp(local_hex, "00000000000000000000000001000000") == 0) {
        snprintf(addr, sizeof(addr), "::1");
      } else {
        snprintf(addr, sizeof(addr), "ipv6");
      }
    }

    /* Deduplicate same port + addr + proto */
    int dup = 0;
    for (int i = 0; i < *port_count; i++) {
      if (ports[i].port == port && strcmp(ports[i].addr, addr) == 0 && strcmp(ports[i].proto, proto) == 0) {
        dup = 1;
        break;
      }
    }
    if (dup) continue;

    const SocketOwner *own = find_socket_owner(owners, owner_count, inode);
    PortEntry *pe = &ports[*port_count];
    pe->port = port;
    snprintf(pe->addr, sizeof(pe->addr), "%s", addr);
    snprintf(pe->proto, sizeof(pe->proto), "%s", proto);
    pe->pid = own ? own->pid : 0;
    snprintf(pe->process, sizeof(pe->process), "%s", own && own->name[0] ? own->name : "");
    (*port_count)++;
  }
  fclose(f);
}

static int collect_processes(ProcEntry *procs, int max_procs, double uptime_sec, long cores) {
  int count = 0;
  long clk_tck = sysconf(_SC_CLK_TCK);
  long page_size = sysconf(_SC_PAGESIZE);
  if (clk_tck <= 0) clk_tck = 100;
  if (page_size <= 0) page_size = 4096;
  if (cores < 1) cores = 1;

  DIR *proc = opendir("/proc");
  if (!proc) return 0;
  struct dirent *de;
  while ((de = readdir(proc)) != NULL && count < max_procs) {
    if (!isdigit((unsigned char)de->d_name[0])) continue;
    int pid = atoi(de->d_name);
    if (pid <= 0) continue;

    char stat_path[128];
    snprintf(stat_path, sizeof(stat_path), "/proc/%d/stat", pid);
    char buf[1024];
    if (!read_first_line(stat_path, buf, sizeof(buf))) continue;

    char *lp = strchr(buf, '(');
    char *rp = strrchr(buf, ')');
    if (!lp || !rp || rp <= lp) continue;

    ProcEntry *pe = &procs[count];
    memset(pe, 0, sizeof(*pe));
    pe->pid = pid;
    size_t nlen = (size_t)(rp - lp - 1);
    if (nlen >= sizeof(pe->name)) nlen = sizeof(pe->name) - 1;
    memcpy(pe->name, lp + 1, nlen);
    pe->name[nlen] = '\0';

    /* Parse fields after ") " */
    char *p = rp + 2;
    pe->state = p[0];
    unsigned long long utime = 0, stime = 0, starttime = 0;
    long rss_pages = 0;
    /* field 3=state, 14=utime, 15=stime, 22=starttime, 24=rss */
    int field = 3;
    char *save = NULL;
    char *tok = strtok_r(p, " ", &save);
    while (tok) {
      if (field == 14) utime = strtoull(tok, NULL, 10);
      else if (field == 15) stime = strtoull(tok, NULL, 10);
      else if (field == 22) starttime = strtoull(tok, NULL, 10);
      else if (field == 24) {
        rss_pages = strtol(tok, NULL, 10);
        break;
      }
      field++;
      tok = strtok_r(NULL, " ", &save);
    }
    if (rss_pages > 0) pe->rss_bytes = (unsigned long long)rss_pages * (unsigned long long)page_size;
    pe->ticks = utime + stime;

    double start_sec = (double)starttime / (double)clk_tck;
    double elapsed = uptime_sec - start_sec;
    if (elapsed > 0.5) {
      double cpu_sec = (double)pe->ticks / (double)clk_tck;
      double pct = (cpu_sec / elapsed) * 100.0;
      if (pct > 100.0 * (double)cores) pct = 100.0 * (double)cores;
      pe->cpu_pct = pct;
    }

    struct stat st;
    char pdir[64];
    snprintf(pdir, sizeof(pdir), "/proc/%d", pid);
    if (stat(pdir, &st) == 0) {
      struct passwd *pw = getpwuid(st.st_uid);
      if (pw && pw->pw_name) snprintf(pe->user, sizeof(pe->user), "%s", pw->pw_name);
      else snprintf(pe->user, sizeof(pe->user), "%u", (unsigned)st.st_uid);
    } else {
      snprintf(pe->user, sizeof(pe->user), "-");
    }

    count++;
  }
  closedir(proc);
  qsort(procs, (size_t)count, sizeof(ProcEntry), cmp_proc_rss);
  return count;
}

static void build_health_json(StrBuf *b) {
  struct utsname u;
  memset(&u, 0, sizeof(u));
  uname(&u);
  unsigned long long rss = read_self_rss_bytes();
  double uptime = read_uptime_sec();
  sb_append(b, "{");
  sb_append(b, "\"ok\":true,");
  sb_append(b, "\"version\":"); sb_json_str(b, AGENT_VERSION); sb_append(b, ",");
  sb_append(b, "\"os\":"); sb_json_str(b, u.sysname[0] ? u.sysname : "Linux"); sb_append(b, ",");
  sb_append(b, "\"arch\":"); sb_json_str(b, u.machine[0] ? u.machine : "unknown"); sb_append(b, ",");
  sb_printf(b, "\"uptimeSec\":%.0f,", uptime);
  sb_append(b, "\"agent\":{");
  sb_append(b, "\"version\":"); sb_json_str(b, AGENT_VERSION); sb_append(b, ",");
  sb_append(b, "\"runtime\":\"c-native\",");
  sb_printf(b, "\"rssBytes\":%llu,", rss);
  sb_printf(b, "\"pid\":%d,", (int)getpid());
  sb_printf(b, "\"port\":%d", g_port);
  sb_append(b, "}}");
}

static void build_snapshot_json(StrBuf *b) {
  char hostname[256] = "unknown";
  gethostname(hostname, sizeof(hostname) - 1);
  char os_pretty[128] = "Linux";
  read_os_pretty_name(os_pretty, sizeof(os_pretty));
  struct utsname u;
  memset(&u, 0, sizeof(u));
  uname(&u);

  long cores = sysconf(_SC_NPROCESSORS_ONLN);
  if (cores < 1) cores = 1;
  double cpu_pct = get_cpu_usage_pct();
  double uptime = read_uptime_sec();
  double l1 = 0, l5 = 0, l15 = 0;
  read_load_avg(&l1, &l5, &l15);

  unsigned long long mem_total = 0, mem_avail = 0, swap_total = 0, swap_free = 0;
  read_memory_info(&mem_total, &mem_avail, &swap_total, &swap_free);
  unsigned long long mem_used = mem_total > mem_avail ? (mem_total - mem_avail) : 0;
  double mem_pct = mem_total > 0 ? ((double)mem_used * 100.0 / (double)mem_total) : 0.0;
  unsigned long long swap_used = swap_total > swap_free ? (swap_total - swap_free) : 0;
  double swap_pct = swap_total > 0 ? ((double)swap_used * 100.0 / (double)swap_total) : 0.0;

  struct statvfs vfs;
  unsigned long long disk_total = 0, disk_avail = 0, disk_used = 0;
  double disk_pct = 0.0;
  if (statvfs("/", &vfs) == 0) {
    disk_total = (unsigned long long)vfs.f_blocks * (unsigned long long)vfs.f_frsize;
    disk_avail = (unsigned long long)vfs.f_bavail * (unsigned long long)vfs.f_frsize;
    unsigned long long disk_free = (unsigned long long)vfs.f_bfree * (unsigned long long)vfs.f_frsize;
    disk_used = disk_total > disk_free ? (disk_total - disk_free) : 0;
    if (disk_total > 0) disk_pct = (double)disk_used * 100.0 / (double)disk_total;
  }

  unsigned long long rx_bytes = 0, tx_bytes = 0;
  read_net_totals(&rx_bytes, &tx_bytes);
  unsigned long long self_rss = read_self_rss_bytes();

  time_t now = time(NULL);
  struct tm tm_utc;
  gmtime_r(&now, &tm_utc);
  char iso_ts[64];
  strftime(iso_ts, sizeof(iso_ts), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);

  ProcEntry *procs = (ProcEntry *)calloc(MAX_PROCS, sizeof(ProcEntry));
  SocketOwner *owners = (SocketOwner *)calloc(MAX_INODES, sizeof(SocketOwner));
  PortEntry *ports = (PortEntry *)calloc(MAX_PORTS, sizeof(PortEntry));

  int proc_count = procs ? collect_processes(procs, MAX_PROCS, uptime, cores) : 0;
  int owner_count = 0;
  int port_count = 0;
  if (owners && ports) {
    collect_socket_owners(owners, &owner_count, MAX_INODES);
    parse_tcp_file("/proc/net/tcp", "tcp", 0, owners, owner_count, ports, &port_count, MAX_PORTS);
    parse_tcp_file("/proc/net/tcp6", "tcp6", 1, owners, owner_count, ports, &port_count, MAX_PORTS);
    qsort(ports, (size_t)port_count, sizeof(PortEntry), cmp_port);
  }

  sb_append(b, "{");
  sb_append(b, "\"collectedAt\":"); sb_json_str(b, iso_ts); sb_append(b, ",");
  sb_append(b, "\"hostname\":"); sb_json_str(b, hostname); sb_append(b, ",");
  sb_append(b, "\"os\":"); sb_json_str(b, os_pretty); sb_append(b, ",");
  sb_append(b, "\"kernel\":"); sb_json_str(b, u.release[0] ? u.release : "unknown"); sb_append(b, ",");
  sb_append(b, "\"arch\":"); sb_json_str(b, u.machine[0] ? u.machine : "unknown"); sb_append(b, ",");
  sb_printf(b, "\"uptimeSec\":%.0f,", uptime);
  sb_printf(b, "\"loadAvg\":[%.2f,%.2f,%.2f],", l1, l5, l15);
  sb_printf(b, "\"cpu\":{\"cores\":%ld,\"usagePercent\":%.1f},", cores, cpu_pct);
  sb_printf(b, "\"memory\":{\"totalBytes\":%llu,\"usedBytes\":%llu,\"availableBytes\":%llu,\"usagePercent\":%.1f},",
            mem_total, mem_used, mem_avail, mem_pct);
  sb_printf(b, "\"swap\":{\"totalBytes\":%llu,\"usedBytes\":%llu,\"usagePercent\":%.1f},",
            swap_total, swap_used, swap_pct);
  sb_printf(b, "\"disk\":{\"path\":\"/\",\"totalBytes\":%llu,\"usedBytes\":%llu,\"availableBytes\":%llu,\"usagePercent\":%.1f},",
            disk_total, disk_used, disk_avail, disk_pct);
  sb_printf(b, "\"network\":{\"rxBytes\":%llu,\"txBytes\":%llu},", rx_bytes, tx_bytes);

  sb_append(b, "\"agent\":{");
  sb_append(b, "\"version\":"); sb_json_str(b, AGENT_VERSION); sb_append(b, ",");
  sb_append(b, "\"runtime\":\"c-native\",");
  sb_printf(b, "\"rssBytes\":%llu,", self_rss);
  sb_printf(b, "\"pid\":%d,", (int)getpid());
  sb_printf(b, "\"port\":%d,", g_port);
  sb_append(b, "\"os\":"); sb_json_str(b, u.sysname[0] ? u.sysname : "Linux"); sb_append(b, ",");
  sb_append(b, "\"arch\":"); sb_json_str(b, u.machine[0] ? u.machine : "unknown");
  sb_append(b, "},");

  sb_append(b, "\"processes\":[");
  int emit_procs = proc_count < TOP_PROCS ? proc_count : TOP_PROCS;
  for (int i = 0; i < emit_procs; i++) {
    if (i > 0) sb_append(b, ",");
    char state_s[2] = {procs[i].state ? procs[i].state : '?', '\0'};
    sb_append(b, "{");
    sb_printf(b, "\"pid\":%d,", procs[i].pid);
    sb_append(b, "\"name\":"); sb_json_str(b, procs[i].name); sb_append(b, ",");
    sb_append(b, "\"state\":"); sb_json_str(b, state_s); sb_append(b, ",");
    sb_append(b, "\"user\":"); sb_json_str(b, procs[i].user); sb_append(b, ",");
    sb_printf(b, "\"rssBytes\":%llu,", procs[i].rss_bytes);
    sb_printf(b, "\"cpuPercent\":%.1f", procs[i].cpu_pct);
    sb_append(b, "}");
  }
  sb_append(b, "],");

  sb_append(b, "\"ports\":[");
  for (int i = 0; i < port_count; i++) {
    if (i > 0) sb_append(b, ",");
    sb_append(b, "{");
    sb_printf(b, "\"port\":%d,", ports[i].port);
    sb_append(b, "\"address\":"); sb_json_str(b, ports[i].addr); sb_append(b, ",");
    sb_append(b, "\"protocol\":"); sb_json_str(b, ports[i].proto); sb_append(b, ",");
    sb_printf(b, "\"pid\":%d,", ports[i].pid);
    sb_append(b, "\"process\":"); sb_json_str(b, ports[i].process);
    sb_append(b, "}");
  }
  sb_append(b, "]");
  sb_append(b, "}");

  free(procs);
  free(owners);
  free(ports);
}

static void send_http(int fd, int code, const char *status, const char *body) {
  size_t blen = strlen(body);
  char hdr[512];
  int hlen = snprintf(
      hdr, sizeof(hdr),
      "HTTP/1.1 %d %s\r\n"
      "Content-Type: application/json; charset=utf-8\r\n"
      "Content-Length: %zu\r\n"
      "Cache-Control: no-store\r\n"
      "X-Content-Type-Options: nosniff\r\n"
      "Connection: close\r\n\r\n",
      code, status, blen);
  if (hlen > 0) {
    (void)send(fd, hdr, (size_t)hlen, MSG_NOSIGNAL);
    size_t sent = 0;
    while (sent < blen) {
      ssize_t n = send(fd, body + sent, blen - sent, MSG_NOSIGNAL);
      if (n <= 0) break;
      sent += (size_t)n;
    }
  }
}

static int extract_bearer(const char *req, char *out, size_t cap) {
  out[0] = '\0';
  const char *line = req;
  while (line && *line) {
    const char *eol = strstr(line, "\r\n");
    size_t len = eol ? (size_t)(eol - line) : strlen(line);
    if (len == 0) break;
    if (len > 14 && strncasecmp(line, "Authorization:", 14) == 0) {
      const char *val = line + 14;
      while (val < line + len && (*val == ' ' || *val == '\t')) val++;
      if ((size_t)(line + len - val) > 7 && strncasecmp(val, "Bearer ", 7) == 0) {
        val += 7;
        size_t tlen = (size_t)(line + len - val);
        while (tlen > 0 && (val[tlen - 1] == ' ' || val[tlen - 1] == '\t')) tlen--;
        if (tlen >= cap) tlen = cap - 1;
        memcpy(out, val, tlen);
        out[tlen] = '\0';
        return 1;
      }
    }
    line = eol ? eol + 2 : NULL;
  }
  return 0;
}

static void handle_client(int fd) {
  struct timeval tv = {3, 0};
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

  char req[MAX_REQ_BYTES + 1];
  ssize_t n = recv(fd, req, MAX_REQ_BYTES, 0);
  if (n <= 0) return;
  req[n] = '\0';

  char method[16] = "";
  char path[256] = "";
  if (sscanf(req, "%15s %255s", method, path) != 2) {
    send_http(fd, 400, "Bad Request", "{\"error\":\"Malformed HTTP request\"}");
    return;
  }
  char *q = strchr(path, '?');
  if (q) *q = '\0';

  if (strcmp(method, "GET") != 0) {
    send_http(fd, 405, "Method Not Allowed", "{\"error\":\"Only GET is supported\"}");
    return;
  }

  if (strcmp(path, "/health") == 0) {
    StrBuf b;
    sb_init(&b, 512);
    build_health_json(&b);
    send_http(fd, 200, "OK", b.data ? b.data : "{}");
    sb_free(&b);
    return;
  }

  if (strcmp(path, "/v1/snapshot") == 0) {
    if (!g_token[0]) {
      send_http(fd, 403, "Forbidden", "{\"error\":\"Agent token not configured on host\"}");
      return;
    }
    char bearer[512];
    if (!extract_bearer(req, bearer, sizeof(bearer)) || !const_time_eq(bearer, g_token)) {
      send_http(fd, 401, "Unauthorized", "{\"error\":\"Invalid or missing Bearer token\"}");
      return;
    }
    StrBuf b;
    sb_init(&b, 16384);
    build_snapshot_json(&b);
    send_http(fd, 200, "OK", b.data ? b.data : "{}");
    sb_free(&b);
    return;
  }

  send_http(fd, 404, "Not Found", "{\"error\":\"Not found\"}");
}

static void print_usage(const char *prog) {
  fprintf(stderr,
          "ServerHub Remote Agent v%s (C native, ultra-low RAM)\n"
          "Usage: %s [--host 0.0.0.0] [--port 9109] [--token SECRET]\n"
          "Env:   SERVERHUB_AGENT_TOKEN, SERVERHUB_AGENT_PORT, SERVERHUB_AGENT_HOST\n",
          AGENT_VERSION, prog);
}

int main(int argc, char **argv) {
  const char *env_tok = getenv("SERVERHUB_AGENT_TOKEN");
  if (env_tok && *env_tok) snprintf(g_token, sizeof(g_token), "%s", env_tok);
  const char *env_port = getenv("SERVERHUB_AGENT_PORT");
  if (env_port && *env_port) g_port = atoi(env_port);
  const char *env_host = getenv("SERVERHUB_AGENT_HOST");
  if (env_host && *env_host) snprintf(g_bind_host, sizeof(g_bind_host), "%s", env_host);

  for (int i = 1; i < argc; i++) {
    if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) {
      g_port = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--host") == 0 && i + 1 < argc) {
      snprintf(g_bind_host, sizeof(g_bind_host), "%s", argv[++i]);
    } else if (strcmp(argv[i], "--token") == 0 && i + 1 < argc) {
      snprintf(g_token, sizeof(g_token), "%s", argv[++i]);
    } else if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
      print_usage(argv[0]);
      return 0;
    }
  }

  if (g_port < 1 || g_port > 65535) {
    fprintf(stderr, "Invalid port: %d\n", g_port);
    return 1;
  }
  if (!g_token[0]) {
    fprintf(stderr, "ERROR: --token or SERVERHUB_AGENT_TOKEN is required (fail-closed auth).\n");
    return 1;
  }

  signal(SIGPIPE, SIG_IGN);
  signal(SIGINT, handle_sig);
  signal(SIGTERM, handle_sig);

  g_prev_cpu = read_cpu_sample();

  int srv = socket(AF_INET, SOCK_STREAM, 0);
  if (srv < 0) {
    perror("socket");
    return 1;
  }
  int opt = 1;
  setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

  struct sockaddr_in addr;
  memset(&addr, 0, sizeof(addr));
  addr.sin_family = AF_INET;
  addr.sin_port = htons((uint16_t)g_port);
  if (inet_pton(AF_INET, g_bind_host, &addr.sin_addr) != 1) {
    addr.sin_addr.s_addr = INADDR_ANY;
  }

  if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
    perror("bind");
    close(srv);
    return 1;
  }
  if (listen(srv, 16) < 0) {
    perror("listen");
    close(srv);
    return 1;
  }

  fprintf(stdout, "ServerHub Agent v%s listening on http://%s:%d (RSS ~%.2f MB)\n",
          AGENT_VERSION, g_bind_host, g_port, (double)read_self_rss_bytes() / (1024.0 * 1024.0));
  fflush(stdout);

  while (g_running) {
    struct sockaddr_in cli;
    socklen_t clen = sizeof(cli);
    int cfd = accept(srv, (struct sockaddr *)&cli, &clen);
    if (cfd < 0) {
      if (errno == EINTR) continue;
      break;
    }
    handle_client(cfd);
    close(cfd);
  }

  close(srv);
  return 0;
}
