// Test persistence: messages survive page reload
const puppeteer = require('puppeteer');

const APP_URL = 'http://localhost:8765/';

async function loginUser(page, username, room, password) {
    await page.goto(APP_URL, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', username);
    await page.type('#roomInput', room);
    await page.type('#passwordInput', password);
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 20000 });
}

async function sendText(page, text) {
    await page.type('#msgInput', text);
    await page.waitForFunction(() => !document.getElementById('sendBtn').disabled);
    await page.click('#sendBtn');
}

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('pageerror', err => console.log('[ERR]', err.message));
    
    console.log('Step 1: Login as Alice');
    await loginUser(page, 'Alice', 'persistroom', 'persistpw');
    console.log('Logged in');

    console.log('\nStep 2: Send some messages');
    await sendText(page, 'Message 1');
    await new Promise(r => setTimeout(r, 500));
    await sendText(page, 'Message 2');
    await new Promise(r => setTimeout(r, 500));
    await sendText(page, 'Message 3');
    await new Promise(r => setTimeout(r, 1000));

    const before = await page.$$eval('.chat-msg', els => els.length);
    console.log(`Sent ${before} messages`);

    console.log('\nStep 3: Reload page');
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'Alice2');
    await page.type('#roomInput', 'persistroom');
    await page.type('#passwordInput', 'persistpw');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 20000 });
    
    await new Promise(r => setTimeout(r, 3000));
    
    const after = await page.$$eval('.chat-msg', els =>
        els.map(e => e.querySelector('.msg-text')?.textContent || ''));
    console.log(`After reload: ${after.length} messages: ${JSON.stringify(after)}`);
    
    if (after.length === 3) {
        console.log('PASS: All 3 messages persisted');
    } else {
        console.log('FAIL: Expected 3, got', after.length);
    }

    await browser.close();
})().catch(err => {
    console.error('ERROR:', err.message);
    process.exit(1);
});
