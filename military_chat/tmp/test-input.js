const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'r');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active');
    await new Promise(r => setTimeout(r, 3000));
    
    console.log('--- TEST: typing and sending ---');
    await page.type('#msgInput', 'A');
    const after1 = await page.$eval('#msgInput', el => el.value);
    console.log('After typing "A":', JSON.stringify(after1));
    
    await page.waitForFunction(() => !document.getElementById('sendBtn').disabled);
    await page.click('#sendBtn');
    await new Promise(r => setTimeout(r, 1000));
    const afterClick1 = await page.$eval('#msgInput', el => el.value);
    console.log('After click send 1:', JSON.stringify(afterClick1));
    
    await page.type('#msgInput', 'B');
    const after2 = await page.$eval('#msgInput', el => el.value);
    console.log('After typing "B":', JSON.stringify(after2));
    
    await page.waitForFunction(() => !document.getElementById('sendBtn').disabled);
    await page.click('#sendBtn');
    await new Promise(r => setTimeout(r, 1000));
    const afterClick2 = await page.$eval('#msgInput', el => el.value);
    console.log('After click send 2:', JSON.stringify(afterClick2));
    
    const msgs = await page.$$eval('.chat-msg', els =>
        els.map(e => e.querySelector('.msg-text')?.textContent || ''));
    console.log('Messages:', JSON.stringify(msgs));
    
    await browser.close();
})().catch(err => console.error(err));
