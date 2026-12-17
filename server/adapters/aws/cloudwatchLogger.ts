export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'SECURITY';

export function logCloudWatchEvent(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    service: 'blissful-abodes-api',
    level,
    event,
    ...meta,
  };
  if (level === 'ERROR') {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}
