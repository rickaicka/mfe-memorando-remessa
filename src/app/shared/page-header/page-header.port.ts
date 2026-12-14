import { TemplateRef } from '@angular/core';

/** Stable, versioned port shared by the host and independently built MFEs. */
export const HUB_PAGE_HEADER_PORT = 'daruix.hub.page-header.v1';
export type HubHeaderSlot = 'actions' | 'identity' | 'standalone';
export interface HubBackAction {
  disabled: () => boolean;
  run: () => void;
}
export interface HubPageHeaderPort {
  registerTemplate(slot: HubHeaderSlot, template: TemplateRef<unknown>): () => void;
  registerBack(action: HubBackAction): () => void;
}
