import React, { useState } from 'react';
import { Menu, QrCode, X } from 'lucide-react';
import type { ConnectionMode } from '../types';

export type AppRoute = '/' | '/live' | '/method' | '/sensor';

interface SiteHeaderProps {
  route: AppRoute;
  connectionMode: ConnectionMode;
  onNavigate: (route: AppRoute) => void;
  onOpenQr: () => void;
}

const NAV_ITEMS: Array<{ path: AppRoute; label: string }> = [
  { path: '/', label: 'Overview' },
  { path: '/live', label: 'Live map' },
  { path: '/method', label: 'Method' },
  { path: '/sensor', label: 'Field sensor' },
];

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  route,
  connectionMode,
  onNavigate,
  onOpenQr,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, target: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setMobileMenuOpen(false);
    onNavigate(target);
  };

  const statusText =
    connectionMode === 'live'
      ? 'Live'
      : connectionMode === 'polling'
        ? 'Polling'
        : 'Syncing';

  const isFluid = route === '/live';

  return (
    <header className="site-header">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <div className={`site-header-inner ${isFluid ? 'fluid' : ''}`}>
        <div className="site-header-left">
          <a
            href="/"
            className="brand-link"
            onClick={(e) => handleLinkClick(e, '/')}
            aria-label="Jammap overview"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="2" y="9" width="3" height="5" rx="1" fill="#f2f5f9" />
              <rect x="6.5" y="3" width="3" height="11" rx="1" fill="#f0a533" />
              <rect x="11" y="6" width="3" height="8" rx="1" fill="#f2f5f9" />
            </svg>
            <span className="brand-wordmark">Jammap</span>
          </a>

          <nav className="site-nav" aria-label="Primary">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.path}
                href={item.path}
                className={`site-nav-link ${route === item.path ? 'active' : ''}`}
                aria-current={route === item.path ? 'page' : undefined}
                onClick={(e) => handleLinkClick(e, item.path)}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="site-header-right">
          <div className="link-status" title="Telemetry stream status">
            <span className={`link-dot ${connectionMode}`} />
            <span>{statusText}</span>
          </div>

          {route === '/live' ? (
            <button
              type="button"
              className="btn btn-primary site-header-cta"
              data-tour="connect"
              onClick={onOpenQr}
            >
              <QrCode size={16} strokeWidth={1.5} />
              <span>Connect phone</span>
            </button>
          ) : (
            <a
              href="/live"
              className="btn btn-primary site-header-cta"
              onClick={(e) => handleLinkClick(e, '/live')}
            >
              <span>Open live map</span>
            </a>
          )}

          <button
            type="button"
            className="btn btn-icon-only mobile-menu-btn"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X size={16} strokeWidth={1.5} />
            ) : (
              <Menu size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav className="mobile-nav-drawer" aria-label="Mobile navigation">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.path}
              href={item.path}
              className={`mobile-nav-link ${route === item.path ? 'active' : ''}`}
              onClick={(e) => handleLinkClick(e, item.path)}
            >
              {item.label}
            </a>
          ))}
          <div style={{ paddingTop: 8 }}>
            {route === '/live' ? (
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenQr();
                }}
              >
                <QrCode size={16} strokeWidth={1.5} />
                <span>Connect phone</span>
              </button>
            ) : (
              <a
                href="/live"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={(e) => handleLinkClick(e, '/live')}
              >
                <span>Open live map</span>
              </a>
            )}
          </div>
        </nav>
      )}
    </header>
  );
};
