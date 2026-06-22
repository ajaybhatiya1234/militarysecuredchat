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
    
    // Use evaluate to directly set values and dispatch events
    const result = await page.evaluate(async () => {
        const input = document.getElementById('msgInput');
        const sendBtn = document.getElementById('sendBtn');
        
        // Type first message
        input.value = 'FIRST';
        input.dispatchEvent(new Event('input'));
        await new Promise(r => setTimeout(r, 100));
        const afterType1 = input.value;
        const btnEnabled1 = !sendBtn.disabled;
        
        // Click send
        sendBtn.click();
        await new Promise(r => setTimeout(r, 500));
        const afterClick1 = input.value;
        
        // Type second
        input.value = 'SECOND';
        input.dispatchEvent(new Event('input'));
        await new Promise(r => setTimeout(r, 100));
        const afterType2 = input.value;
        
        // Click send
        sendBtn.click();
        await new Promise(r => setTimeout(r, 500));
        const afterClick2 = input.value;
        
        const msgs = [...document.querySelectorAll('.chat-msg')].map(e =>
            e.querySelector('.msg-text')?.textContent || ''
        );
        
        return { afterType1, btnEnabled1, afterClick1, afterType2, afterClick2, msgs };
    });
    console.log('Result:', JSON.stringify(result, null, 2));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
