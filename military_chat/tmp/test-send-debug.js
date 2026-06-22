const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('pageerror', e => console.log('[ERR]', e.message));
    page.on('console', m => console.log(`[${m.type()}]`, m.text()));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomX1');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    await new Promise(r => setTimeout(r, 5000));
    
    console.log('--- testing send via evaluate ---');
    const r1 = await page.evaluate(async () => {
        const log = [];
        const i = document.getElementById('msgInput');
        const b = document.getElementById('sendBtn');
        i.value = 'hello';
        i.dispatchEvent(new Event('input'));
        log.push('after type: input="' + i.value + '" disabled=' + b.disabled);
        b.click();
        await new Promise(r => setTimeout(r, 500));
        log.push('after click: input="' + i.value + '" disabled=' + b.disabled);
        return log;
    });
    r1.forEach(l => console.log(l));
    
    console.log('\n--- testing send via puppeteer click ---');
    await page.focus('#msgInput');
    await page.type('#msgInput', 'world');
    const beforeClick = await page.evaluate(() => {
        return {
            input: document.getElementById('msgInput').value,
            disabled: document.getElementById('sendBtn').disabled,
        };
    });
    console.log('Before puppeteer click:', JSON.stringify(beforeClick));
    
    await page.click('#sendBtn');
    await new Promise(r => setTimeout(r, 1500));
    const afterClick = await page.evaluate(() => {
        return {
            input: document.getElementById('msgInput').value,
            disabled: document.getElementById('sendBtn').disabled,
            msgs: document.querySelectorAll('.chat-msg').length,
        };
    });
    console.log('After puppeteer click:', JSON.stringify(afterClick));
    
    await browser.close();
})().catch(err => console.error(err.message));
