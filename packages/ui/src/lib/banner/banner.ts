import { Component, computed, input } from '@angular/core';

export type BannerVariant = 'danger' | 'success';

/** The ARIA live-region role each variant announces itself with: an error interrupts, a success doesn't. */
const ROLE_BY_VARIANT: Record<BannerVariant, string> = {
  danger: 'alert',
  success: 'status',
};

/**
 * An inline message surface (a failed request, a saved draft). Used instead of `window.alert()` —
 * see the `angular-keycloak-app` skill's ban on native dialogs. Replaces the per-app
 * `error-banner` components `fair-data-point-client` and `federated-catalog-client` each used to
 * carry, and takes projected content (not a `message` string) so a banner can also hold a list
 * or a link.
 *
 * The look is `@health-ri/theme`'s `.banner`/`.banner--<variant>`; the host element carries the
 * classes itself rather than wrapping a `<p>`, so there's no extra element in between.
 */
@Component({
  selector: 'ui-banner',
  templateUrl: './banner.html',
  styleUrl: './banner.scss',
  host: {
    class: 'banner',
    '[class.banner--danger]': 'variant() === "danger"',
    '[class.banner--success]': 'variant() === "success"',
    '[attr.role]': 'role()',
  },
})
export class Banner {
  readonly variant = input<BannerVariant>('danger');

  protected readonly role = computed(() => ROLE_BY_VARIANT[this.variant()]);
}
