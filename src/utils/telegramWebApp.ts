import {useCallback, useEffect, useRef, useState} from 'react';

export type TelegramHapticType = 'light' | 'medium' | 'success' | 'error';

export interface TelegramWebAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

interface TelegramBackButton {
  isVisible?: boolean;
  show: () => void;
  hide: () => void;
  onClick: (callback: () => void) => void;
  offClick: (callback: () => void) => void;
}

interface TelegramMainButton {
  text?: string;
  color?: string;
  textColor?: string;
  isVisible?: boolean;
  isActive?: boolean;
  setText: (text: string) => void;
  setParams: (params: {
    text?: string;
    color?: string;
    text_color?: string;
    is_active?: boolean;
    is_visible?: boolean;
  }) => void;
  show: () => void;
  hide: () => void;
  enable: () => void;
  disable: () => void;
  showProgress?: (leaveActive?: boolean) => void;
  hideProgress?: () => void;
  onClick: (callback: () => void) => void;
  offClick: (callback: () => void) => void;
}

interface TelegramHapticFeedback {
  impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
  notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
}

export interface TelegramWebAppInstance {
  initData?: string;
  initDataUnsafe?: {
    user?: TelegramWebAppUser;
    auth_date?: number;
    start_param?: string;
  };
  colorScheme?: 'light' | 'dark';
  ready: () => void;
  expand: () => void;
  close?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  BackButton?: TelegramBackButton;
  MainButton?: TelegramMainButton;
  HapticFeedback?: TelegramHapticFeedback;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppInstance;
    };
  }
}

export interface TelegramWebAppAuthResult {
  ok: boolean;
  linkedRole?: 'STUDENT' | 'TEACHER' | 'ADMIN' | 'GUEST';
  preferredLang?: 'OM' | 'AM' | 'EN';
  enrollmentId?: string;
  fullName?: string;
  grade?: string;
  section?: string;
  stream?: string;
  username?: string;
  activeAppCode?: string | null;
  error?: string;
}

const EXEC_HEADER_NAVY = '#0B2545';
const EXEC_BOTTOM_NAVY = '#071930';
let chromeInitialized = false;

export function getTelegramWebApp(): TelegramWebAppInstance | null {
  if (typeof window === 'undefined') return null;
  return window.Telegram?.WebApp ?? null;
}

export function isTelegramMiniAppActive(): boolean {
  const tg = getTelegramWebApp();
  return Boolean(tg?.initData && tg.initData.trim().length > 0);
}

export function initTelegramMiniAppChrome(): boolean {
  const tg = getTelegramWebApp();
  if (!tg?.initData || !tg.initData.trim()) return false;
  if (chromeInitialized) return true;
  chromeInitialized = true;
  try {
    tg.ready();
  } catch {
    // ignore unsupported client method
  }
  try {
    tg.expand();
  } catch {
    // ignore unsupported client method
  }
  try {
    tg.setHeaderColor?.(EXEC_HEADER_NAVY);
  } catch {
    // older Telegram clients may reject hex colors
  }
  try {
    tg.setBackgroundColor?.(EXEC_HEADER_NAVY);
  } catch {
    // ignore unsupported client method
  }
  try {
    tg.setBottomBarColor?.(EXEC_BOTTOM_NAVY);
  } catch {
    // available in Bot API 7.10+
  }
  return true;
}

export function triggerHaptic(type: TelegramHapticType = 'light'): void {
  const tg = getTelegramWebApp();
  if (!tg?.initData || !tg.HapticFeedback) return;
  try {
    if (type === 'light' || type === 'medium') {
      tg.HapticFeedback.impactOccurred(type);
    } else {
      tg.HapticFeedback.notificationOccurred(type);
    }
  } catch {
    // ignore haptic errors on unsupported devices
  }
}

export function useTelegramWebApp() {
  const [active, setActive] = useState<boolean>(() => isTelegramMiniAppActive());
  const [initData, setInitData] = useState<string>(() => getTelegramWebApp()?.initData?.trim() || '');
  const [user, setUser] = useState<TelegramWebAppUser | null>(
    () => getTelegramWebApp()?.initDataUnsafe?.user ?? null,
  );
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>(
    () => (getTelegramWebApp()?.colorScheme === 'dark' ? 'dark' : 'light'),
  );

  useEffect(() => {
    const syncState = () => {
      const tg = getTelegramWebApp();
      const rawInit = tg?.initData?.trim() || '';
      if (rawInit) {
        initTelegramMiniAppChrome();
        setActive(true);
        setInitData(rawInit);
        setUser(tg?.initDataUnsafe?.user ?? null);
        setColorScheme(tg?.colorScheme === 'dark' ? 'dark' : 'light');
        return true;
      }
      return false;
    };

    if (syncState()) return;

    // Brief retry in case deferred telegram-web-app.js finishes right after mount
    const t1 = window.setTimeout(syncState, 180);
    const t2 = window.setTimeout(syncState, 700);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const haptic = useCallback((type: TelegramHapticType = 'light') => {
    triggerHaptic(type);
  }, []);

  return {
    isTelegramMiniApp: active,
    initData,
    user,
    colorScheme,
    triggerHaptic: haptic,
  };
}

export function useTelegramBackButton(enabled: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.initData || !tg.BackButton) return;
    const bb = tg.BackButton;

    if (!enabled) {
      try {
        bb.hide();
      } catch {
        // ignore
      }
      return;
    }

    const handler = () => {
      triggerHaptic('light');
      onBackRef.current();
    };

    try {
      bb.onClick(handler);
      bb.show();
    } catch {
      // ignore
    }

    return () => {
      try {
        bb.offClick(handler);
        bb.hide();
      } catch {
        // ignore
      }
    };
  }, [enabled]);
}

export interface TelegramMainButtonOptions {
  visible: boolean;
  text: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  color?: string;
  textColor?: string;
}

export function useTelegramMainButton(opts: TelegramMainButtonOptions): void {
  const onClickRef = useRef(opts.onClick);
  onClickRef.current = opts.onClick;

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.initData || !tg.MainButton) return;
    const mb = tg.MainButton;

    if (!opts.visible) {
      try {
        mb.hideProgress?.();
        mb.hide();
      } catch {
        // ignore
      }
      return;
    }

    const handler = () => {
      if (opts.disabled || opts.loading) return;
      triggerHaptic('medium');
      onClickRef.current();
    };

    try {
      mb.setParams({
        text: opts.text,
        color: opts.color || '#D99B26',
        text_color: opts.textColor || '#0B2545',
        is_active: !opts.disabled && !opts.loading,
        is_visible: true,
      });
      if (opts.loading) {
        mb.showProgress?.(false);
        mb.disable();
      } else {
        mb.hideProgress?.();
        if (opts.disabled) mb.disable();
        else mb.enable();
      }
      mb.onClick(handler);
      mb.show();
    } catch {
      // ignore
    }

    return () => {
      try {
        mb.offClick(handler);
        mb.hideProgress?.();
        mb.hide();
      } catch {
        // ignore
      }
    };
  }, [opts.visible, opts.text, opts.disabled, opts.loading, opts.color, opts.textColor]);
}

export async function verifyTelegramWebAppInitData(
  workerBaseUrl: string,
  initData: string,
): Promise<TelegramWebAppAuthResult> {
  const cleanBase = workerBaseUrl.trim().replace(/\/+$/, '');
  const cleanInit = initData.trim();
  if (!cleanBase || !cleanInit) {
    return {ok: false, error: 'Missing Telegram Mini App context.'};
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${cleanBase}/public/telegram/webapp-auth`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({initData: cleanInit}),
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as TelegramWebAppAuthResult | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Verification failed (HTTP ${res.status})`};
    }
    return data;
  } catch {
    return {ok: false, error: 'Could not verify Telegram session right now.'};
  } finally {
    window.clearTimeout(timer);
  }
}
