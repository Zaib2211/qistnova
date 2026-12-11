import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isNativeApp } from '../lib/nativeFiles';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || isNativeApp()) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className={compact ? 's' : ''}
        style={compact ? { minHeight: 34, padding: '5px 11px', fontSize: 12 } : undefined}
      >
        <Download size={compact ? 14 : 15} />
        ایپ انسٹال کریں
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          className="s"
          style={compact ? { minHeight: 34, padding: '5px 11px', fontSize: 12 } : undefined}
          onClick={() => setShowGuide(true)}
        >
          <Smartphone size={compact ? 14 : 15} />
          آئی فون پر انسٹال
        </button>

        {showGuide && (
          <div className="modal-backdrop" onClick={() => setShowGuide(false)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="row">
                <b>آئی فون / آئی پیڈ پر ایپ انسٹال کریں</b>
                <button
                  type="button"
                  className="s"
                  style={{ minHeight: 34, padding: '5px 12px', fontSize: 12 }}
                  onClick={() => setShowGuide(false)}
                >
                  بند کریں
                </button>
              </div>
              <p className="k" style={{ fontSize: 14, lineHeight: 1.8, marginTop: 12 }}>
                1. Safari کے نیچے <strong>Share</strong> بٹن دبائیں۔
                <br />
                2. نیچے جا کر <strong>Add to Home Screen</strong> منتخب کریں۔
              </p>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
