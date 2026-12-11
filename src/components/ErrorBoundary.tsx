import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'غیر متوقع خرابی پیش آگئی',
    };
  }

  componentDidCatch(error: Error) {
    console.error('QistNova ErrorBoundary caught:', error);
  }

  private getFriendlyUrduMessage(): string {
    const raw = this.state.message;
    if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
      return 'کلاؤڈ تک رسائی کی اجازت نہیں ملی۔ براہِ کرم چیک کریں کہ رابطہ نمبر اور 4 ہندسوں کا سنک کوڈ درست ہے یا دوبارہ گوگل سائن ان کریں۔';
    }
    if (raw.includes('the client is offline')) {
      return 'انٹرنیٹ یا کلاؤڈ ڈیٹا بیس سے رابطہ نہیں ہو پا رہا۔ براہِ کرم انٹرنیٹ چیک کریں۔';
    }
    return 'کلاؤڈ سنک کے دوران عارضی مسئلہ آیا ہے۔ نیچے بٹن دبا کر دوبارہ کوشش کریں۔';
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w" style={{ paddingTop: 48 }}>
          <div className="c" style={{ padding: 20, textAlign: 'center' }}>
            <h1 style={{ marginTop: 0 }}>QistNova</h1>
            <p className="k" style={{ fontSize: 14, lineHeight: 1.7 }}>
              {this.getFriendlyUrduMessage()}
            </p>
            <button
              style={{ marginTop: 12 }}
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              واپس جائیں / دوبارہ کوشش کریں
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
