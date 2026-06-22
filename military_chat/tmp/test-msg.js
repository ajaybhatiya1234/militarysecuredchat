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
    await page.type('#roomInput', 'roomABC');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 30000 });
    await new Promise(r => setTimeout(r, 5000));
    
    console.log('=== Sending 3 messages ===');
    const result = await page.evaluate(async () => {
        const log = [];
        const input = document.getElementById('msgInput');
        const sendBtn = document.getElementById('sendBtn');
        
        const sendAndCheck = async (text) => {
            input.value = text;
            input.dispatchEvent(new Event('input'));
            log.push(`Input set to "${input.value}"`);
            sendBtn.click();
            // Wait for the async send to complete
            await new Promise(r => setTimeout(r, 1500));
            log.push(`After send "${text}", input value: "${input.value}"`);
        };
        
        await sendAndCheck('FIRST');
        await sendAndCheck('SECOND');
        await sendAndCheck('THIRD');
        
        const msgs = [...document.querySelectorAll('.chat-msg')].map(e =>
            e.querySelector('.msg-text')?.textContent || ''
        );
        log.push('Messages: ' + JSON.stringify(msgs));
        return log;
    });
    result.forEach(l => console.log(l));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
