# `@lemon/mobile-shell`

Единая framework-agnostic мобильная оболочка для Capacitor 9 приложений экосистемы **LemonStack** (`lemon-quick`, `feed-watchers`, `feed-app`).

## Что внутри
- **Runtime detection** (`isCapacitorNative`, `isMobileShellRuntime`, `getShellRuntimeKind`, `isNarrowViewport`, `subscribeNarrowViewport`).
- **Native Bridge** (`syncStatusBar`, `tapHaptic`, `notifyHaptic`, `dismissKeyboard`, `openExternalUrl` через Chrome Custom Tabs, `getNetworkStatus` / `subscribeNetworkStatus`, `storageGet` / `storageSet` через `@capacitor/preferences`).
- **Back Button Stack** (`registerBackHandler(fn, priority)` — единый LIFO-стек с приоритетами: модалки → шиты → навигация → `minimizeApp`).
- **LAN ↔ Tailscale Network Manager** (`buildStandardLemonPresets`, `createNetworkEnvManager` — пресеты `192.168.1.100` / `100.72.50.18`, кастомные URL, пинг-пробы и умный `autoSelectReachableMode` с учётом `@capacitor/network`).
- **Android Share Intent Bridge** (`subscribeIncomingShares`, `consumeNativePendingShare`, `extractSharedUrl`).
- **Базовые мобильные стили** (`styles/mobile-base.css` — `safe-area-inset-*`, touch targets, overscroll).
- **Общий скрипт сборки и Wi-Fi ADB деплоя APK** (`scripts/build-capacitor-apk.ps1`).
