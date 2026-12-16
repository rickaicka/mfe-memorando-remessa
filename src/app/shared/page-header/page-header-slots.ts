import { Component, Directive, Inject, Input, OnDestroy, OnInit, Optional, TemplateRef, ViewContainerRef, input, output } from '@angular/core';
import { ButtonComponent } from '@daruix/hub-ui';
import { HUB_PAGE_HEADER_PORT, type HubHeaderSlot, type HubPageHeaderPort } from './page-header.port';

/** Keep the template's original binding context even when rendered in the Shell. */
@Directive({ selector: 'ng-template[hubHeaderSlot]', standalone: true })
export class HubHeaderSlotDirective implements OnInit, OnDestroy {
  @Input({ required: true }) hubHeaderSlot!: HubHeaderSlot;
  private unregister?: () => void;
  constructor(private readonly template: TemplateRef<unknown>, private readonly view: ViewContainerRef,
    @Optional() @Inject(HUB_PAGE_HEADER_PORT) private readonly port: HubPageHeaderPort | null) {}
  ngOnInit(): void {
    if (!this.port) this.view.createEmbeddedView(this.template);
    else if (this.hubHeaderSlot !== 'standalone') this.unregister = this.port.registerTemplate(this.hubHeaderSlot, this.template);
  }
  ngOnDestroy(): void { this.unregister?.(); }
}

/** The host renders the actual button. Standalone remote development has a fallback. */
@Component({
  selector: 'hub-page-back', standalone: true, imports: [ButtonComponent],
  template: `@if (!port) { <drx-button type="button" variant="tertiary" font="gothic" size="small" [disabled]="disabled()" (click)="backRequested.emit()"><span aria-hidden="true">←</span> Voltar</drx-button> }`,
  styles: [':host { display: contents; }']
})
export class HubPageBackComponent implements OnInit, OnDestroy {
  readonly disabled = input(false);
  readonly backRequested = output<void>();
  private unregister?: () => void;
  constructor(@Optional() @Inject(HUB_PAGE_HEADER_PORT) readonly port: HubPageHeaderPort | null) {}
  ngOnInit(): void {
    this.unregister = this.port?.registerBack({ disabled: () => this.disabled(), run: () => this.backRequested.emit() });
  }
  ngOnDestroy(): void { this.unregister?.(); }
}

/** Page actions use one DS variant/size/font contract, regardless of the MFE. */
@Component({
  selector: 'hub-page-action', standalone: true, imports: [ButtonComponent],
  template: `<drx-button type="button" [variant]="variant()" font="gothic" size="small" [disabled]="disabled()" (click)="actionRequested.emit()"><ng-content /></drx-button>`,
  styles: [':host { display: inline-flex; min-width: 0; max-width: 100%; }']
})
export class HubPageActionComponent {
  readonly variant = input<'primary' | 'secondary' | 'tertiary'>('primary');
  readonly disabled = input(false);
  readonly actionRequested = output<void>();
}
