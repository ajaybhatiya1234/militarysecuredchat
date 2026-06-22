const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    page.on('pageerror', err => console.log('[ERR]', err.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'r');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 30000 });
    await new Promise(r => setTimeout(r, 5000));
    
    console.log('=== Testing input clearing ===');
    
    // Type first message
    await page.focus('#msgInput');
    await page.type('#msgInput', 'FIRST');
    console.log('After typing FIRST:', await page.$eval('#msgInput', e => e.value));
    
    // Click send
    await page.click('#sendBtn');
    await new Promise(r => setTimeout(r, 200));
    console.log('After click 1 (200ms):', await page.$eval('#msgInput', e => e.value));
    await new Promise(r => setTimeout(r, 1000));
    console.log('After click 1 (1200ms):', await page.$eval('#msgInput', e => e.value));
    
    // Type second message
    await page.focus('#msgInput');
    await page.type('#msgInput', 'SECOND');
    console.log('After typing SECOND:', await page.$eval('#msgInput', e => e.value));
    
    await page.click('#sendBtn');
    await new Promise(r => setTimeout(r, 200));
    console.log('After click 2 (200ms):', await page.$eval('#msgInput', e => e.value));
    await new Promise(r => setTimeout(r, 1000));
    console.log('After click 2 (1200ms):', await page.$eval('#msgInput', e => e.value));
    
    const msgs = await page.$$eval('.chat-msg', els => els.map(e => e.querySelector('.msg-text')?.textContent));
    console.log('Final messages:', JSON.stringify(msgs));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
