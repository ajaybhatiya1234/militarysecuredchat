const puppeteer = require('puppeteer');

const APP_URL = 'http://localhost:8765/';

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    
    browser.on('targetcreated', t => console.log('[TARGET CREATED]', t.type(), t.url()));
    browser.on('targetdestroyed', t => console.log('[TARGET DESTROYED]', t.type()));
    browser.on('disconnected', () => console.log('[BROWSER DISCONNECTED]'));

    const page1 = await browser.newPage();
    page1.on('crash', () => console.log('[p1 CRASHED]'));
    page1.on('close', () => console.log('[p1 CLOSED]'));
    page1.on('pageerror', err => console.log('[p1 PAGE ERROR]', err.message));
    page1.on('console', msg => console.log(`[p1 ${msg.type()}]`, msg.text()));

    console.log('Step 1: Loading page1');
    await page1.goto(APP_URL, { waitUntil: 'networkidle2' });
    console.log('Step 2: Page1 loaded');
    
    await page1.waitForSelector('#usernameInput');
    console.log('Step 3: Login form visible');

    await page1.type('#usernameInput', 'Alice');
    await page1.type('#roomInput', 'room1');
    await page1.type('#passwordInput', 'pw1234');
    console.log('Step 4: Form filled');
    
    await page1.click('#enterBtn');
    console.log('Step 5: Clicked enter');
    
    await page1.waitForSelector('#chatScreen.active', { timeout: 20000 });
    console.log('Step 6: Chat screen active');

    await new Promise(r => setTimeout(r, 5000));
    
    const s1 = await page1.evaluate(() => ({
        conn: document.getElementById('connStatus').textContent.trim(),
        role: document.getElementById('myRole').textContent.trim(),
        peerId: document.getElementById('myPeerId').textContent.trim(),
    }));
    console.log('Step 7: Alice state', JSON.stringify(s1));

    // Now create page2
    console.log('\nStep 8: Creating page2');
    const page2 = await browser.newPage();
    page2.on('crash', () => console.log('[p2 CRASHED]'));
    page2.on('close', () => console.log('[p2 CLOSED]'));
    page2.on('pageerror', err => console.log('[p2 PAGE ERROR]', err.message));
    
    await page2.goto(APP_URL, { waitUntil: 'networkidle2' });
    await page2.waitForSelector('#usernameInput');
    await page2.type('#usernameInput', 'Bob');
    await page2.type('#roomInput', 'room1');
    await page2.type('#passwordInput', 'pw1234');
    await page2.click('#enterBtn');
    await page2.waitForSelector('#chatScreen.active', { timeout: 20000 });
    console.log('Step 9: Bob in chat');

    await new Promise(r => setTimeout(r, 10000));
    
    const s2 = await page2.evaluate(() => ({
        conn: document.getElementById('connStatus').textContent.trim(),
        role: document.getElementById('myRole').textContent.trim(),
        peerId: document.getElementById('myPeerId').textContent.trim(),
    }));
    console.log('Step 10: Bob state', JSON.stringify(s2));

    // Try sending a message
    console.log('\nStep 11: Alice sends message');
    await page1.type('#msgInput', 'Hello!');
    await page1.waitForFunction(() => !document.getElementById('sendBtn').disabled, { timeout: 5000 });
    await page1.click('#sendBtn');
    console.log('Step 12: Clicked send');
    
    await new Promise(r => setTimeout(r, 5000));
    
    const m1 = await page1.$$eval('.chat-msg', els => els.map(e => ({
        text: e.querySelector('.msg-text')?.textContent || '',
        sent: e.classList.contains('sent'),
        rec: e.classList.contains('received'),
    })));
    console.log('Step 13: Alice messages', JSON.stringify(m1));
    
    const m2 = await page2.$$eval('.chat-msg', els => els.map(e => ({
        text: e.querySelector('.msg-text')?.textContent || '',
        sent: e.classList.contains('sent'),
        rec: e.classList.contains('received'),
    })));
    console.log('Step 14: Bob messages', JSON.stringify(m2));
    
    await browser.close();
    console.log('\nDone.');
})().catch(err => {
    console.error('ERROR:', err.message);
    console.error(err.stack);
    process.exit(1);
});
