# codex-auth-vault

خزنة لنسخة دخول Codex (اشتراك ChatGPT)، عشان جلسات Claude Code على الكلاود تبدأ من غير كود في المتصفح.

- **الـ Worker** (`src/index.js`): نسخة رئيسية واحدة من `auth.json` في Durable Object.
  - الجلسات بتاخد نسخة **من غير refresh token**، فمش بتقدر تجدد أي حاجة، ومفيش تعارض بين الجلسات.
  - النسخة الكاملة للأدمن بس (الـ refresher).
- **`scripts/codex-vault`**: `pull` · `push` · `status`.
- **`.github/workflows/refresh.yml`**: يومي، لو التوكن قرّب يخلص يشغّل Codex عشان يجدده ويرجّعه للخزنة.

التوكنز نفسها مش في الريبو: توكن الجلسة في Network secrets لبيئة `codex-cloud-bridge`، وتوكن الأدمن في GitHub Actions secret `CODEX_VAULT_ADMIN_TOKEN`.
