# Bulgarian HR Network

Статичен лендинг за Bulgarian HR Network, предназначен за GitHub Pages и субдомейн на Sofia Summit Center.

## Какво съдържа

- Hero секция: full-screen слайдер с 13 снимки (скрипт `hero-slider-all-photos` в `index.html`), смяна през 4,5 сек. Под текста — ред с темата на следващата среща (`.hero-event`) и бутон с цената.
- Секции за общността, лекторите, снимките от събитията и регистрацията.
- Форма за регистрация с български полета и достъпни radio/checkbox контроли.
- Подготвен поток към DSK Payment Link след попълване на формата.
- Следваща среща: 9 декември 2026 г., 19:00 ч., Sofia Summit Center — „HR отвъд логиката“ с Камелия А. Игнатова; гост на вечерта Кристина Ронкова (таро).
- Цена на билета: 13 €. Билетът (код + QR) се праща по имейл до 24 часа след плащането (задачата `hr-network-daily-payments`).
- До формата: адрес, линк към Google Maps и бележка за паркинга (`.register-place`).
- AWS backend в `backend/` за регистрация, DSK webhook и SES имейли.
- Видимото име и URL slug-ът са „Bulgarian HR Network“: `/events/bulgarian-hr-network/`.
- Билети за 2–5 души в една поръчка (`#ticket-qty`): за колегите е задължително само името, позиция и имейл са „(по желание)“. Записва се в `POST /api/hr-group`, после пренасочва към платежния линк в ДСК за съответния брой (`PAYMENT_LINKS` в `script.js`).
- Игра „Запознай се“ за срещите: `igra/` (играчи), `igra/ekran/` (голям екран в залата), `rezultati/` (класиране за годината), `../checkin/igra/` (екип). Подробно в главния `README.md`, раздел „Игра „Запознай се““.
- Статии за всяка среща: `statii/` (подменю „Статии ▾“), снимки: подменю „Снимки ▾“.

## Локален preview

```powershell
node preview-server.cjs
```

След това отвори `http://127.0.0.1:4173/`.

## Публикуване

1. В GitHub включи Pages от branch `main` и папка `/ (root)`.
2. За субдомейн добави `CNAME` файл с точния адрес и DNS CNAME запис към GitHub Pages.
3. За backend изпълни `backend/deploy.ps1 -Action apply` и постави output `api_url` в `api-config.js` като `window.HR_API_BASE`.
4. Потвърди sender email-а в Amazon SES.
5. DSK webhook-ът е конфигуриран като POST към AWS API Gateway за `Deposited` събития със Symmetric signing.

## Поддръжка

- Hero каруселът се управлява в `index.html`, script `hero-slider-all-photos`, масив `photos`. Снимките от 28.10.2026 са в `assets/events/hr-2026-10-28-*.jpg`.
- Новите снимки са хоризонтални, 1920×1081 px, JPEG с качество около 78, плюс WebP копие. За всяка снимка в `assets/events/` има и `*-960.webp` (960 px) за телефон: слайдерът и статичните `<img>` ги ползват чрез `srcset`. Нова снимка = добави и 960 px копие. Не добавяй `hero-05.jpg` обратно.
- Стария фонов ротатор (`heroPhotos` в `script.js`, `--hero-photo`) е махнат — беше скрит зад слайдера и сваляше снимки на всеки 5 сек.
- Снимките в долните секции са в `assets/events/`.
- Линкът към Pixieset се поддържа в секцията „Снимки от събития“ на `index.html`.
- Backend инструкциите и Terraform променливите са в `backend/README.md`.
- Горното меню: на компютър (≥1181 px) е на един ред; между 761 и 1180 px се показва бутонът с трите черти (`<style id="nav-fit">` в `index.html`).
- Лентата с числата показва „11 срещи годишно (без август)“ вместо дата, за да не остарява.
- Играта: сървърът е общият Cloudflare Worker (`backend/src/game.js` в корена на репото). Промени по него се пускат с `npx wrangler d1 migrations apply …` и `npx wrangler deploy` — пуска ги Красен.


## Актуално състояние

- Hero-ът е full-screen с 13 различни снимки, плъзгаща анимация и работещи бутони назад, пауза/продължи и напред. Зарежда само текущата и съседните снимки, а при `prefers-reduced-motion` не се върти автоматично.
- Клик върху hero снимка отваря оригиналния файл за преглед или изтегляне.
- Основните секции са full-width; съдържанието запазва четима вътрешна ширина.
- Header менюто е статично и не следва потребителя при скрол.
- Responsive/cross-browser CSS покрива desktop, tablet и mobile ширини, без хоризонтален скрол.
- Линкове към галериите: 28.10.2026 `https://krasen2000kstanev-hub.github.io/Pixiset--/gallery.html?slug=hr-sreshta-28-10-fde3b4#photos`, 25.09.2026 `https://krasen2000kstanev-hub.github.io/Pixiset--/gallery.html?slug=hr-sreshta-d33703`, 07.07.2026 `https://krasen2000kstanev-hub.github.io/Pixiset--/gallery.html?slug=hr-sreshta-e4f128`.
- Снимки от 28.10.2026 има още в „Снимки от събития“, секцията със следващия лектор, секцията с историята и картата на началната страница.
