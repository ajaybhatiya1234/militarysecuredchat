const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    page.on('pageerror', err => console.log('[ERR]', err.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomA');
    await page.type('#passwordInput', 'p1234');
    
    await page.click('#enterBtn');
    
    try {
        await page.waitForSelector('#chatScreen.active', { timeout: 30000 });
        console.log('Chat screen active');
    } catch (e) {
        const warnings = await page.evaluate(() => 
            [...document.querySelectorAll('.toast')].map(e => e.textContent));
        console.log('Toasts:', warnings);
        const audit = await page.evaluate(() =>
            [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()));
        console.log('Audit:', audit);
        process.exit(1);
    }
    
    await new Promise(r => setTimeout(r, 5000));
    
    const result = await page.evaluate(async () => {
        const log = [];
        const input = document.getElementById('msgInput');
        const sendBtn = document.getElementById('sendBtn');
        
        log.push('--- TEST 1 ---');
        input.value = 'FIRST';
        input.dispatchEvent(new Event('input'));
        log.push('before send: ' + JSON.stringify(input.value));
        sendBtn.click();
        await new Promise(r => setTimeout(r, 1000));
        log.push('after send: ' + JSON.stringify(input.value));
        
        log.push('--- TEST 2 ---');
        input.value = 'SECOND';
        input.dispatchEvent(new Event('input'));
        log.push('before send: ' + JSON.stringify(input.value));
        sendBtn.click();
        await new Promise(r => setTimeout(r, 1000));
        log.push('after send: ' + JSON.stringify(input.value));
        
        const msgs = [...document.querySelectorAll('.chat-msg')].map(e =>
            e.querySelector('.msg-text')?.textContent || ''
        );
        log.push('messages: ' + JSON.stringify(msgs));
        return log;
    });
    result.forEach(l => console.log(l));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
