const puppeteer = require('puppeteer');

const APP_URL = 'http://localhost:8765/';

async function loginUser(page, username, room, password) {
    await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 20000 });
    await page.waitForSelector('#usernameInput', { timeout: 10000 });
    await page.type('#usernameInput', username);
    await page.type('#roomInput', room);
    await page.type('#passwordInput', password);
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 15000 });
}

async function sendMessage(page, text) {
    await page.type('#msgInput', text);
    await page.waitForFunction(
        () => !document.getElementById('sendBtn').disabled,
        { timeout: 5000 }
    );
    await page.click('#sendBtn');
}

async function getMessages(page) {
    return page.$$eval('.chat-msg', (els) =>
        els.map((e) => ({
            text: e.querySelector('.msg-text')?.textContent || '',
            sender: e.querySelector('.msg-sender')?.textContent || '(self)',
            sent: e.classList.contains('sent'),
        }))
    );
}

async function test() {
    const browser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page1 = await browser.newPage();
    page1.on('pageerror', err => console.log('[p1 ERROR]', err.message));
    page1.on('console', msg => { if (msg.type() === 'error') console.log('[p1 ERR]', msg.text()); });

    const page2 = await browser.newPage();
    page2.on('pageerror', err => console.log('[p2 ERROR]', err.message));
    page2.on('console', msg => { if (msg.type() === 'error') console.log('[p2 ERR]', msg.text()); });

    console.log('Test 1: Alice and Bob login to same room');
    await loginUser(page1, 'Alice', 'room1', 'pw1234');
    await loginUser(page2, 'Bob', 'room1', 'pw1234');
    console.log('Both logged in');

    await new Promise(r => setTimeout(r, 10000));

    const s1 = await page1.evaluate(() => ({
        conn: document.getElementById('connStatus').textContent.trim(),
        role: document.getElementById('myRole').textContent.trim(),
        peers: document.getElementById('participantCount').textContent.trim(),
    }));
    const s2 = await page2.evaluate(() => ({
        conn: document.getElementById('connStatus').textContent.trim(),
        role: document.getElementById('myRole').textContent.trim(),
        peers: document.getElementById('participantCount').textContent.trim(),
    }));
    console.log('Alice:', JSON.stringify(s1));
    console.log('Bob:  ', JSON.stringify(s2));

    const code1 = await page1.$eval('#verifyCode', el => el.textContent);
    const code2 = await page2.$eval('#verifyCode', el => el.textContent);
    console.log(`Verify codes: ${code1} vs ${code2} -> ${code1 === code2 ? 'MATCH' : 'MISMATCH'}`);

    console.log('\nTest 2: Alice sends, Bob receives');
    await sendMessage(page1, 'Hello Bob!');
    await new Promise(r => setTimeout(r, 4000));
    
    const m1 = await getMessages(page1);
    const m2 = await getMessages(page2);
    console.log(`Alice sees ${m1.length} msgs: ${JSON.stringify(m1.map(m => m.text))}`);
    console.log(`Bob sees ${m2.length} msgs: ${JSON.stringify(m2.map(m => m.text))}`);
    
    const got = m2.some(m => m.text.includes('Hello Bob'));
    console.log(got ? 'PASS: Bob received' : 'FAIL: Bob did not receive');

    console.log('\nTest 3: Bob replies');
    await sendMessage(page2, 'Hi Alice!');
    await new Promise(r => setTimeout(r, 4000));
    
    const m1b = await getMessages(page1);
    const m2b = await getMessages(page2);
    console.log(`Alice sees ${m1b.length} msgs`);
    console.log(`Bob sees ${m2b.length} msgs`);
    
    const gotReply = m1b.some(m => m.text.includes('Hi Alice'));
    console.log(gotReply ? 'PASS: Alice received reply' : 'FAIL: Alice did not receive');

    console.log('\nTest 4: Wrong password');
    const page3 = await browser.newPage();
    page3.on('pageerror', err => console.log('[p3 ERROR]', err.message));
    await loginUser(page3, 'Eve', 'room1', 'WRONG');
    await new Promise(r => setTimeout(r, 6000));
    const code3 = await page3.$eval('#verifyCode', el => el.textContent);
    console.log(`Eve's verify code: ${code3} (should differ from ${code1})`);
    console.log(code3 !== code1 ? 'PASS' : 'FAIL');

    await browser.close();
    console.log('\nAll tests done.');
}

test().catch(err => {
    console.error('TEST FAILED:', err.message);
    console.error(err.stack);
    process.exit(1);
});
