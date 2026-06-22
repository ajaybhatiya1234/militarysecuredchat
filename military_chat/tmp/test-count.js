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
    await page.type('#roomInput', 'roomCnt');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    await new Promise(r => setTimeout(r, 5000));
    
    const info = await page.evaluate(() => ({
        participantCount: document.getElementById('participantCount')?.textContent,
        participantListItems: document.querySelectorAll('.participant-item').length,
        participantListHTML: document.getElementById('participantList')?.innerHTML.substring(0, 300),
    }));
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
