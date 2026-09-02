// src/utils/securitySanitizer.ts
// Redaction utility to ensure sensitive broker keys, access tokens, and passwords are never output in logs/UI

export function sanitizeTerminalLogMessage(msg: string): string {
  if (!msg || typeof msg !== 'string') return '';
  
  return msg
    .replace(/(api_?key|apiKey)\s*[:=]\s*['"]?[a-zA-Z0-9_\-]+['"]?/gi, '$1=***REDACTED***')
    .replace(/(access_?token|accessToken|token)\s*[:=]\s*['"]?[a-zA-Z0-9_\-\.]{10,}['"]?/gi, '$1=***REDACTED***')
    .replace(/(api_?secret|apiSecret|secret)\s*[:=]\s*['"]?[a-zA-Z0-9_\-]+['"]?/gi, '$1=***REDACTED***')
    .replace(/(password|pin|totp)\s*[:=]\s*['"]?[a-zA-Z0-9_\-]+['"]?/gi, '$1=***REDACTED***');
}
