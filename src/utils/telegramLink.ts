const rawBotUrl = (
  import.meta.env.VITE_TELEGRAM_BOT_URL as string | undefined
)?.trim();

const rawBotHandle = (
  import.meta.env.VITE_TELEGRAM_BOT_HANDLE as string | undefined
)?.trim();

export const OFFICIAL_TELEGRAM_BOT_URL =
  rawBotUrl && /^https:\/\/t\.me\/[A-Za-z0-9_]{4,}$/i.test(rawBotUrl)
    ? rawBotUrl
    : 'https://t.me/BiftuBariSchoolBot';

export const OFFICIAL_TELEGRAM_BOT_HANDLE = rawBotHandle
  ? rawBotHandle.startsWith('@')
    ? rawBotHandle
    : `@${rawBotHandle}`
  : '@BiftuBariSchoolBot';
