/** standalone 页面使用的基础颜色和版面样式。 */
export const STANDALONE_THEME_CSS: string = `
:root {
  color-scheme: light;
  --dsw-static-neutral-bluish-00: rgb(255, 255, 255);
  --dsw-static-neutral-bluish-50: rgb(249, 250, 251);
  --dsw-static-neutral-bluish-300: rgb(207, 211, 214);
  --dsw-static-neutral-bluish-400: rgb(173, 178, 184);
  --dsw-static-neutral-bluish-600: rgb(129, 133, 140);
  --dsw-static-neutral-bluish-700: rgb(97, 102, 107);
  --dsw-static-neutral-bluish-800: rgb(53, 54, 56);
  --dsw-static-neutral-bluish-850: rgb(44, 44, 46);
  --dsw-static-neutral-bluish-875: rgb(35, 35, 36);
  --dsw-static-neutral-bluish-900: rgb(27, 27, 28);
  --dsw-static-neutral-bluish-950: rgb(21, 21, 23);
  --dsw-static-neutral-bluish-1000: rgb(15, 17, 21);
  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-1: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-border-l1: rgba(0, 0, 0, 0.04);
  --dsw-alias-border-l2: rgba(0, 0, 0, 0.1);
  --dsw-alias-border-control: rgba(15, 17, 21, 0.46);
  --dsw-alias-fill-hover: #eef2f7;
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-700);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-600);
  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-400);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-markdown-hr: #cbd5e1;
  /* DSH 静态调色板供语义状态别名使用。 */
  --dsw-static-deepseek-100: rgb(228, 237, 253);
  --dsw-static-deepseek-400: rgb(122, 170, 255);
  --dsw-static-deepseek-500: rgb(65, 118, 230);
  --dsw-static-deepseek-800: rgb(52, 65, 91);
  --dsw-static-green-100: rgb(230, 250, 237);
  --dsw-static-green-400: rgb(78, 209, 126);
  --dsw-static-green-500: rgb(34, 197, 94);
  --dsw-static-green-900: rgb(35, 60, 44);
  --dsw-static-amber-100: rgb(254, 245, 231);
  --dsw-static-amber-400: rgb(247, 173, 49);
  --dsw-static-amber-500: rgb(245, 158, 11);
  --dsw-static-amber-600: rgb(221, 134, 41);
  --dsw-static-amber-900: rgb(39, 36, 31);
  --dsw-static-red-400: rgb(242, 90, 90);
  --dsw-static-red-600: rgb(236, 19, 19);

  /* DSH 浅色主题语义状态别名。 */
  --dsw-alias-state-business-primary: var(--dsw-static-deepseek-500);
  --dsw-alias-state-business-tertiary: var(--dsw-static-deepseek-100);
  --dsw-alias-state-success-primary: var(--dsw-static-green-500);
  --dsw-alias-state-success-secondary: var(--dsw-static-green-400);
  --dsw-alias-state-success-tertiary: var(--dsw-static-green-100);
  --dsw-alias-state-warn-label: var(--dsw-static-amber-600);
  --dsw-alias-state-warn-primary: var(--dsw-static-amber-500);
  --dsw-alias-state-warn-secondary: var(--dsw-static-amber-400);
  --dsw-alias-state-warn-tertiary: var(--dsw-static-amber-100);
  --dsw-alias-state-error-primary: var(--dsw-static-red-600);
  --dsw-alias-state-error-secondary: var(--dsw-static-red-400);
  --dsw-static-deepseek-300: rgb(183, 200, 254);
  --dsw-static-deepseek-450: rgb(86, 134, 254);
  --dsw-static-blue-450: rgb(77, 147, 248);
}
body[data-ds-dark-theme] {
  color-scheme: dark;
  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-950);
  --dsw-alias-bg-layer-1: var(--dsw-static-neutral-bluish-875);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-850);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-border-l1: rgba(255, 255, 255, 0.06);
  --dsw-alias-border-l2: rgba(255, 255, 255, 0.12);
  --dsw-alias-border-control: rgba(249, 250, 251, 0.42);
  --dsw-alias-fill-hover: #2b3542;
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-300);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-400);
  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-600);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-900);
  --dsw-alias-markdown-hr: #465365;
  /* DSH 深色主题语义状态别名。 */
  --dsw-alias-state-business-primary: var(--dsw-static-deepseek-400);
  --dsw-alias-state-business-tertiary: var(--dsw-static-deepseek-800);
  --dsw-alias-state-success-primary: var(--dsw-static-green-500);
  --dsw-alias-state-success-secondary: var(--dsw-static-green-400);
  --dsw-alias-state-success-tertiary: var(--dsw-static-green-900);
  --dsw-alias-state-warn-label: var(--dsw-static-amber-600);
  --dsw-alias-state-warn-primary: var(--dsw-static-amber-500);
  --dsw-alias-state-warn-secondary: var(--dsw-static-amber-400);
  --dsw-alias-state-warn-tertiary: var(--dsw-static-amber-900);
  --dsw-alias-state-error-primary: var(--dsw-static-red-400);
  --dsw-alias-state-error-secondary: var(--dsw-static-red-400);
}
:root, body, [data-genui], [data-genui-panel], [data-genui-plot] {
  --dsl-g-font-stat: max(34px, calc(var(--dsh-content-font-size, 14px) * 2));
  --dsl-g-font-stat-hero: max(44px, calc(var(--dsh-content-font-size, 14px) * 2.588235294));
  --dsl-g-font-mega: max(52px, calc(var(--dsh-content-font-size, 14px) * 3.058823529));
  --dsl-g-font-display: max(28px, calc(var(--dsh-content-font-size, 14px) * 1.647058824));
  --dsl-g-font-h1: max(24px, calc(var(--dsh-content-font-size, 14px) * 1.411764706));
  --dsl-g-font-h2: max(19px, calc(var(--dsh-content-font-size, 14px) * 1.117647059));
  --dsl-g-font-h3: max(16px, calc(var(--dsh-content-font-size, 14px) * 0.941176471));
  --dsl-g-font-body: max(14.5px, calc(var(--dsh-content-font-size, 14px) * 0.852941176));
  --dsl-g-font-title: max(13.5px, calc(var(--dsh-content-font-size, 14px) * 0.794117647));
  --dsl-g-font-meta: max(12.5px, calc(var(--dsh-content-font-size, 14px) * 0.735294118));
  --dsl-g-font-data: max(12px, calc(var(--dsh-content-font-size, 14px) * 0.705882353));
}
:root, body {
  --dsl-g-radius-surface: 12px;
  --dsl-g-radius-control: 8px;
  --dsl-g-radius-sm: 6px;
  --dsl-g-radius-pill: 999px;
  --dsl-g-font-mono: var(--ds-font-family-code, ui-monospace, 'SF Mono', monospace);
  --dsl-g-gap-lg: 16px;
  --dsl-g-gap-xl: 24px;
  --dsl-g-gap-md: 12px;
  --dsl-g-gap-sm: 8px;
  --dsl-g-gap-xs: 4px;
  --dsl-g-dur-fast: 0.15s;
  --dsl-g-dur-grow: 0.6s;
  --dsl-g-dur-reveal: 0.25s;
  --dsl-g-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --dsl-g-border: var(--dsw-alias-border-l1, var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12)));
  --dsl-g-border-strong: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12));
  --dsl-g-border-surface: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 12%, transparent);
  --dsl-g-border-control: var(--dsw-alias-border-control, color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 46%, transparent));
  --dsl-g-tint: 12%;
  --dsl-g-tint-quiet: 8%;
  --dsl-g-tint-strong: 14%;
  --dsl-g-blocks-tint: var(--dsl-g-tint);
  --dsl-g-blocks-fill: var(--dsl-g-tint-strong);
  --dsl-g-blocks-border: 30%;
  --dsl-g-accent: var(--dsw-alias-state-business-primary, #4f8ef7);
  --dsl-g-accent-soft: color-mix(in srgb, var(--dsl-g-accent) var(--dsl-g-tint), transparent);
  --dsl-g-hover: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 4%, transparent);
  --dsl-g-hover-strong: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 8%, transparent);
  --dsl-g-zebra: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 2.5%, transparent);
  --dsl-g-surface: var(--dsh-genui-surface, var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, var(--dsw-alias-markdown-code-block, #fff))));
  --dsl-g-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.10);
  --dsl-g-shadow-overlay: var(--dsl-g-shadow-card), 0 8px 24px rgba(0, 0, 0, 0.06);
  --dsl-g-accent-fill: color-mix(in srgb, var(--dsl-g-accent) 84%, #0b1220);
  --dsl-g-ink-on-accent: #ffffff;
  --dsl-g-ink-accent: color-mix(in srgb, var(--dsl-g-accent) 78%, var(--dsw-alias-label-primary, #0f1115));
  --dsl-g-ink-success: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 56%, var(--dsw-alias-label-primary, #0f1115));
  --dsl-g-ink-warn: color-mix(in srgb, var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #dd8629)) 58%, var(--dsw-alias-label-primary, #0f1115));
  --dsl-g-ink-danger: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 82%, var(--dsw-alias-label-primary, #0f1115));
  --dsl-g-ink-muted: color-mix(in srgb, var(--dsw-alias-label-tertiary, #61666b) 70%, var(--dsw-alias-label-primary, #0f1115));
}
body[data-ds-dark-theme] {
  --dsl-g-surface: var(--dsh-genui-surface, color-mix(in srgb, var(--dsw-alias-label-primary) 4%, var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, var(--dsw-alias-markdown-code-block, transparent)))));
  --dsl-g-shadow-card: 0 1px 2px rgba(0, 0, 0, 0.24);
  --dsl-g-shadow-overlay: var(--dsl-g-shadow-card), 0 8px 24px rgba(0, 0, 0, 0.18);
  --dsl-g-border-control: var(--dsw-alias-border-control, color-mix(in srgb, var(--dsw-alias-label-primary, #f9fafb) 42%, transparent));
  --dsl-g-tint: 18%;
  --dsl-g-tint-quiet: 12%;
  --dsl-g-blocks-tint: 28%;
  --dsl-g-blocks-fill: 28%;
  --dsl-g-blocks-border: 50%;
  --dsl-g-accent-fill: var(--dsl-g-accent);
  --dsl-g-ink-on-accent: #0b1220;
  --dsl-g-ink-accent: color-mix(in srgb, var(--dsl-g-accent) 76%, var(--dsw-alias-label-primary, #f9fafb));
  --dsl-g-ink-success: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 68%, var(--dsw-alias-label-primary, #f9fafb));
  --dsl-g-ink-warn: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 74%, var(--dsw-alias-label-primary, #f9fafb));
  --dsl-g-ink-danger: color-mix(in srgb, var(--dsw-alias-state-error-primary, #f25a5a) 62%, var(--dsw-alias-label-primary, #f9fafb));
  --dsl-g-ink-muted: color-mix(in srgb, var(--dsw-alias-label-tertiary, #adb2b8) 88%, var(--dsw-alias-label-primary, #f9fafb));
}
html { min-height: 100%; }
body { margin: 0; min-height: 100vh; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
#genui-root { width: min(1200px, calc(100% - 32px)); margin: 0 auto; padding: 32px 0 56px; }
`
