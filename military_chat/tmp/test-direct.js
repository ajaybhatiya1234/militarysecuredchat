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
    await page.evaluate(() => {
        document.getElementById('usernameInput').value = 'A';
        document.getElementById('roomInput').value = 'r';
        document.getElementById('passwordInput').value = 'p1234';
    });
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    await new Promise(r => setTimeout(r, 5000));
    
    const result = await page.evaluate(async () => {
        const log = [];
        const input = document.getElementById('msgInput');
        const sendBtn = document.getElementById('sendBtn');
        
        // Simulate full send by calling sendMessage directly
        log.push('--- TEST 1 ---');
        input.value = 'FIRST';
        input.dispatchEvent(new Event('input'));
        log.push('input value before send: ' + input.value);
        sendBtn.click();
        // Wait for async send to complete
        await new Promise(r => setTimeout(r, 800));
        log.push('input value after send: ' + JSON.stringify(input.value));
        
        log.push('--- TEST 2 ---');
        input.value = 'SECOND';
        input.dispatchEvent(new Event('input'));
        log.push('input value before send: ' + input.value);
        sendBtn.click();
        await new Promise(r => setTimeout(r, 800));
        log.push('input value after send: ' + JSON.stringify(input.value));
        
        log.push('--- TEST 3 ---');
        input.value = 'THIRD';
        input.dispatchEvent(new Event('input'));
        log.push('input value before send: ' + input.value);
        sendBtn.click();
        await new Promise(r => setTimeout(r, 800));
        log.push('input value after send: ' + JSON.stringify(input.value));
        
        const msgs = [...document.querySelectorAll('.chat-msg')].map(e =>
            e.querySelector('.msg-text')?.textContent || ''
        );
        log.push('messages: ' + JSON.stringify(msgs));
        
        return log;
    });
    result.forEach(l => console.log(l));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
