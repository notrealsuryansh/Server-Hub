import React from 'react';

export const staticHtml = true;

export default function AboutStaticPage() {
  return (
    <section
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
          maxWidth: '720px',
          margin: '0 auto',
          backgroundColor: '#111113',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: '18px',
          padding: '24px',
        }}
      >
        <h1 style={{ fontSize: '28px', fontWeight: 700, margin: 0 }}>ServerHub Architecture</h1>
        <p style={{ color: '#A1A1AA', fontSize: '14px', lineHeight: 1.6 }}>
          Non-sensitive documentation route eligible for RustJX build-time static HTML generation. Private runtime telemetry, environment secrets, and live server logs always remain runtime-authenticated and never enter static build outputs.
        </p>
      </div>
    </section>
  );
}
