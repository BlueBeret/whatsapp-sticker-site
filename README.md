# WhatsApp Sticker Site

This project contains the English and Indonesian pages and a Cloudflare Worker.
The Worker serves the pages, video ranges and the latest status sample.
The examples use sample media and a dummy phone number.

## Run the site locally

1. Install Node.js 24.15.0.
2. Run `npm ci`.
3. Run `npm test`.
4. Run `npm run build`.
5. Run `npm run dev`.
6. Open the local address that Wrangler prints.

## Test the local Worker

1. Put `STATUS_TOKEN=local-test` in a local file named `.dev.vars`.
2. Run `npm run dev -- --port 8792`.
3. Run `node test/local-worker.mjs` in a second terminal.

The test sends a sample to the local database. Use the sample token only for this test.
The site uses the sample settings in the build scripts by default. Use only trusted values for build variables.

## License

The Apache License 2.0 covers the code and sample media.
The fonts retain their SIL Open Font License notices in `assets/fonts`.
