/* eslint-disable no-console */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const METADATA_URL = 'https://raw.githubusercontent.com/TurboWarp/desktop/master/scripts/library-files.json';
const OUTPUT_DIR = path.resolve(__dirname, '../static/offline-assets');
const MANIFEST_FILE = path.resolve(__dirname, '../src/lib/offline-assets.json');
const CONCURRENCY = 12;

const digest = (algorithm, data) => crypto.createHash(algorithm).update(data).digest('hex');

const run = async () => {
    const metadataResponse = await fetch(METADATA_URL);
    if (!metadataResponse.ok) {
        throw new Error(`Unable to download asset metadata: HTTP ${metadataResponse.status}`);
    }
    const assets = await metadataResponse.json();
    if (!Array.isArray(assets) || assets.length === 0) {
        throw new Error('Scratch library asset metadata is empty or invalid.');
    }

    await fs.promises.mkdir(OUTPUT_DIR, {recursive: true});
    const ids = [];
    let next = 0;
    const worker = async () => {
        while (next < assets.length) {
            const asset = assets[next++];
            const url = new URL(asset.src);
            const extension = path.extname(url.pathname).toLowerCase();
            if (!/^[a-f0-9]{32}$/.test(asset.md5) || !/^\.(png|svg|wav)$/.test(extension)) {
                throw new Error(`Invalid library asset metadata: ${asset.src}`);
            }
            const filename = `${asset.md5}${extension}`;
            const response = await fetch(asset.src);
            if (!response.ok) {
                throw new Error(`Unable to download ${asset.src}: HTTP ${response.status}`);
            }
            const data = Buffer.from(await response.arrayBuffer());
            const actualMD5 = digest('md5', data);
            const actualSHA256 = digest('sha256', data);
            if (actualMD5 !== asset.md5 || actualSHA256 !== asset.sha256) {
                throw new Error(`Checksum mismatch for ${asset.src}`);
            }
            await fs.promises.writeFile(path.join(OUTPUT_DIR, filename), data);
            ids.push(asset.md5);
            if (ids.length % 100 === 0) {
                console.log(`Verified ${ids.length}/${assets.length} library assets`);
            }
        }
    };

    await Promise.all(Array(CONCURRENCY).fill(0).map(worker));
    ids.sort();
    await fs.promises.writeFile(MANIFEST_FILE, `${JSON.stringify(ids, null, 2)}\\n`);
    console.log(`Downloaded and verified ${ids.length} Scratch library assets.`);
};

run().catch(error => {
    console.error(error);
    process.exit(1);
});
