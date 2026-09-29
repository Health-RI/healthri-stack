import type { Preview } from '@storybook/angular';

/**
 * The toolbar's theme choices. `System` sets no attribute, so the theme follows the OS's
 * `prefers-color-scheme` exactly as the apps do; `Light`/`Dark` set `data-theme` on `<html>`,
 * the explicit override `@health-ri/theme`'s `_tokens.scss` supports.
 */
enum Theme {
  System = 'system',
  Light = 'light',
  Dark = 'dark',
}

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Which of `_tokens.scss`'s palettes to preview",
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: Theme.System, title: 'System' },
          { value: Theme.Light, title: 'Light' },
          { value: Theme.Dark, title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: Theme.System },
  decorators: [
    (story, context) => {
      // Set on <html>, exactly where an app would set it, so every token override applies the
      // same way it does in the real app (not scoped to a wrapper element).
      const theme = context.globals['theme'] as Theme;
      if (theme === Theme.System) {
        delete document.documentElement.dataset['theme'];
      } else {
        document.documentElement.dataset['theme'] = theme;
      }
      return story();
    },
  ],
  parameters: {
    layout: 'padded',
  },
};

export default preview;
