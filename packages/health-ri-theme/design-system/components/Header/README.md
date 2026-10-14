# Header

Navy application header with the dot-grid brand mark, primary navigation and the sign-in state: `.header` and its `__brand`, `__brand-mark`, `__nav`, `__nav-link`, `__auth` parts.

Source: the FAIR Data Point client's `layout/header`. Each app owns its header markup and passes its own app name and nav links.

- Background `color-primary` in both themes; text `color-text-on-primary`; padding `0.75rem 1.5rem`, gap `1.5rem`, wraps on narrow screens.
- Brand: app name in the `brand` style beside `.header__brand-mark`, a 1.1rem dot grid of `color-highlight` dots on a 0.4rem pitch. The mark is an original accent inspired by Health-RI's logo, not the logo itself.
- Active nav link: bold with a 2px `color-highlight` underline (8.96:1 on navy).
- Log out is an outline button re-inked with `color-text-on-primary`; its hover is a 12% `color-text-on-primary` tint mixed at the point of use. Log in is a primary button.
