const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    async function newUser(name) {
        const page = await browser.newPage();
        page.on('pageerror', e => console.log(`[${name} ERR]`, e.message));
        await page.goto('http://localhost:8765/', { timeout: 60000 });
        await page.waitForSelector('#usernameInput', { timeout: 60000 });
        await page.type('#usernameInput', name);
        await page.type('#roomInput', 'room3');
        await page.type('#passwordInput', 'pw1234');
        await page.click('#enterBtn');
        await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
        // Patch to capture console
        await page.evaluate(() => {
            window.__logs = [];
            const orig = console.log;
            console.log = (...a) => { window.__logs.push(a.join(' ')); orig.apply(console, a); };
        });
        return page;
    }

    async function sendMsg(page, text) {
        await page.evaluate(async (t) => {
            const i = document.getElementById('msgInput');
            const b = document.getElementById('sendBtn');
            i.value = t;
            i.dispatchEvent(new Event('input'));
            b.click();
            await new Promise(r => setTimeout(r, 500));
        }, text);
    }

    async function getMsgs(page) {
        return page.evaluate(() => 
            [...document.querySelectorAll('.chat-msg')].map(e => ({
                text: e.querySelector('.msg-text')?.textContent || '',
                sender: e.querySelector('.msg-sender')?.textContent || '(self)',
            }))
        );
    }

    console.log('=== 3-User Mesh Test ===\n');
    
    const alice = await newUser('Alice');
    console.log('Alice joined');
    await new Promise(r => setTimeout(r, 5000));

    const bob = await newUser('Bob');
    console.log('Bob joined');
    await new Promise(r => setTimeout(r, 8000));

    const charlie = await newUser('Charlie');
    console.log('Charlie joined');
    await new Promise(r => setTimeout(r, 10000));

    // Check participant counts
    const aPeers = await alice.$eval('#participantCount', e => e.textContent);
    const bPeers = await bob.$eval('#participantCount', e => e.textContent);
    const cPeers = await charlie.$eval('#participantCount', e => e.textContent);
    console.log(`Participants: Alice=${aPeers}, Bob=${bPeers}, Charlie=${cPeers}`);

    // Check roles
    const aRole = await alice.$eval('#myRole', e => e.textContent);
    const bRole = await bob.$eval('#myRole', e => e.textContent);
    const cRole = await charlie.$eval('#myRole', e => e.textContent);
    console.log(`Roles: Alice=${aRole}, Bob=${bRole}, Charlie=${cRole}`);

    // Send messages
    console.log('\n--- Sending messages ---');
    await sendMsg(alice, 'Hello everyone from Alice!');
    await new Promise(r => setTimeout(r, 3000));
    await sendMsg(bob, 'Bob here!');
    await new Promise(r => setTimeout(r, 3000));
    await sendMsg(charlie, 'Charlie checking in');
    await new Promise(r => setTimeout(r, 3000));

    const aMsgs = await getMsgs(alice);
    const bMsgs = await getMsgs(bob);
    const cMsgs = await getMsgs(charlie);

    console.log(`\nAlice sees ${aMsgs.length} messages:`);
    aMsgs.forEach(m => console.log(`  [${m.sender}] ${m.text}`));
    console.log(`\nBob sees ${bMsgs.length} messages:`);
    bMsgs.forEach(m => console.log(`  [${m.sender}] ${m.text}`));
    console.log(`\nCharlie sees ${cMsgs.length} messages:`);
    cMsgs.forEach(m => console.log(`  [${m.sender}] ${m.text}`));

    const allGotAlice = bMsgs.some(m => m.text.includes('Alice')) && cMsgs.some(m => m.text.includes('Alice'));
    const allGotBob = aMsgs.some(m => m.text.includes('Bob')) && cMsgs.some(m => m.text.includes('Bob'));
    const allGotCharlie = aMsgs.some(m => m.text.includes('Charlie')) && bMsgs.some(m => m.text.includes('Charlie'));

    console.log(`\nResults:`);
    console.log(`  Bob & Charlie got Alice's msg:  ${allGotAlice ? 'PASS' : 'FAIL'}`);
    console.log(`  Alice & Charlie got Bob's msg:  ${allGotBob ? 'PASS' : 'FAIL'}`);
    console.log(`  Alice & Bob got Charlie's msg:  ${allGotCharlie ? 'PASS' : 'FAIL'}`);

    await browser.close();
})().catch(err => console.error('TEST FAILED:', err.message));
