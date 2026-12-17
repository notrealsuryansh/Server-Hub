use serde::Serialize;
use sysinfo::System;

#[derive(Serialize)]
pub struct PageProps {
    pub app_name: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub total_memory_mb: u64,
    pub cpu_count: usize,
    pub ssr_engine: &'static str,
    pub static_html: bool,
}

/// Companion RustJX data loader (`app/page.rs`) paired with `app/page.tsx`.
/// Returns non-sensitive host capabilities only; credentials, env secrets,
/// and live logs are never serialized into SSR HTML payloads.
pub async fn load() -> PageProps {
    let mut sys = System::new();
    sys.refresh_memory();
    sys.refresh_cpu_usage();

    PageProps {
        app_name: "ServerHub",
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        total_memory_mb: sys.total_memory() / (1024 * 1024),
        cpu_count: sys.cpus().len(),
        ssr_engine: if cfg!(feature = "boa") && !cfg!(feature = "v8") {
            "boa"
        } else {
            "v8"
        },
        static_html: false,
    }
}
