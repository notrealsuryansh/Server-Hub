import React from 'react';

interface PageProps {
  app_name: string;
  os: string;
  arch: string;
  total_memory_mb: number;
  cpu_count: number;
  ssr_engine: string;
  static_html: boolean;
}

export default function RustjxHomePage(props: PageProps) {
  return (
    <main
      style={{
        minHeight: '100vh',
        backgroundColor: '#000000',
        color: '#F5F5F7',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", sans-serif',
        padding: '32px',
      }}
    >
      <div
        style={{
          maxWidth: '960px',
          margin: '0 auto',
          backgroundColor: '#111113',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: '18px',
          padding: '24px',
        }}
      >
        <h1 style={{ fontSize: '32px', fontWeight: 700, margin: 0 }}>{props.app_name} Native Edge</h1>
        <p style={{ color: '#A1A1AA', fontSize: '14px', marginTop: '8px' }}>
          Server-rendered via RustJX ({props.ssr_engine}) on {props.os} ({props.arch}) with {props.cpu_count} CPU cores and {props.total_memory_mb} MB RAM.
        </p>
        <p style={{ color: '#A1A1AA', fontSize: '13px', marginTop: '12px' }}>
          Dynamic dashboards, logs, and credentials are never statically prerendered (static_html={String(props.static_html)}).
        </p>
      </div>
    </main>
  );
}
