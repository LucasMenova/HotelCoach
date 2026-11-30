/**
 * HTML simples e seguro para e-mail ao hóspede, com a marca do hotel.
 * Tabelas + estilos inline (compatível com Gmail/Outlook). O corpo chega
 * como texto puro e é escapado; parágrafos por linha em branco.
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function linkify(escaped: string): string {
  return escaped.replace(
    /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g,
    (url) => `<a href="${url}" style="color:#1F5C5E;text-decoration:underline;">${url}</a>`,
  )
}

export function renderGuestEmailHtml(opts: { hotelName: string; subject: string; body: string }): string {
  const hotel = escapeHtml(opts.hotelName || 'Hotel')
  const paragraphs = opts.body
    .trim()
    .split(/\n{2,}/)
    .map((p) => linkify(escapeHtml(p)).replace(/\n/g, '<br>'))
    .map((p) => `<p style="margin:0 0 16px 0;">${p}</p>`)
    .join('')

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#F4F1EA;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EA;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FBF9F5;border:1px solid #E4DED2;border-radius:14px;">
      <tr><td style="padding:28px 32px 8px 32px;font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:-0.01em;color:#1C1C17;">
        ${hotel}
      </td></tr>
      <tr><td style="padding:0 32px;"><div style="height:1px;background:#E4DED2;"></div></td></tr>
      <tr><td style="padding:24px 32px 8px 32px;font-family:-apple-system,'Segoe UI',Inter,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1C17;">
        ${paragraphs}
      </td></tr>
      <tr><td style="padding:8px 32px 28px 32px;font-family:'IBM Plex Mono',Menlo,Consolas,monospace;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:#7A7468;">
        Responda este e-mail para falar com a recepção
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
}
