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
      message: error?.message || 'Unexpected application error.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-lg mx-auto mt-12 fk-card p-6 space-y-3 text-center">
          <h2 className="text-lg font-bold text-[#212121]">
            Something went wrong
          </h2>
          <p className="text-xs text-[#878787] break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2 rounded-sm bg-[#2874F0] text-white text-xs font-bold cursor-pointer"
          >
            Reload Storefront
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
