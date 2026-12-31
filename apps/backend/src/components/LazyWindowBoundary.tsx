// Around a window whose file is fetched when it is opened. A missing file closes the window
// and shows the new-version bar; the screen under it, and what is typed there, stay. The
// page's ErrorBoundary would reload over it.

import { Component, type ReactNode } from 'react';
import { isStaleChunkError } from '../lib/use-version-check';
import { offerNewerVersion } from './NewVersionBanner';

export class LazyWindowBoundary extends Component<{ onClose: () => void; children: ReactNode }, { error?: unknown }> {
  override state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) { return { error }; }

  override componentDidCatch(error: unknown) {
    if (!isStaleChunkError(error)) return;
    offerNewerVersion();
    this.props.onClose();
  }

  override render() {
    if (this.state.error === undefined) return this.props.children;
    if (isStaleChunkError(this.state.error)) return null;
    throw this.state.error;
  }
}
