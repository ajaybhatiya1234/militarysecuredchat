const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', m => console.log(`[${m.type()}]`, m.text()));
    page.on('pageerror', e => console.log('[ERR]', e.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'Alice');
    await page.type('#roomInput', 'roomDebug');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    await new Promise(r => setTimeout(r, 8000));
    
    console.log('--- sending ---');
    await page.evaluate(() => {
        const i = document.getElementById('msgInput');
        const b = document.getElementById('sendBtn');
        i.value = 'hello';
        i.dispatchEvent(new Event('input'));
        b.click();
    });
    await new Promise(r => setTimeout(r, 15000));
    
    const state = await page.evaluate(() => ({
        input: document.getElementById('msgInput').value,
        disabled: document.getElementById('sendBtn').disabled,
        msgs: document.querySelectorAll('.chat-msg').length,
    }));
    console.log('Final state:', JSON.stringify(state));
    
    await browser.close();
})().catch(err => console.error(err.message));
