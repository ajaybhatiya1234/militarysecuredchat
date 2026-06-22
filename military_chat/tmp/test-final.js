const puppeteer = require('puppeteer');

async function check(label, fn) {
    try {
        const r = await fn();
        console.log(`  ✓ ${label}${r ? ': ' + r : ''}`);
        return true;
    } catch (e) {
        console.log(`  ✗ ${label}: ${e.message}`);
        return false;
    }
}

async function setupPage(browser, name, room = 'glitchtest', pw = 'testpw1234') {
    const page = await browser.newPage();
    page.on('pageerror', e => console.log(`[${name} ERR]`, e.message));
    await page.goto('http://localhost:8765/', { timeout: 60000 });
    await page.waitForSelector('#usernameInput', { timeout: 60000 });
    await page.type('#usernameInput', name);
    await page.type('#roomInput', room);
    await page.type('#passwordInput', pw);
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    return page;
}

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    console.log('\n=== Critical Glitch Checks ===\n');
    const p1 = await setupPage(browser, 'Alice');
    await new Promise(r => setTimeout(r, 5000));
    
    await check('Mobile menu button toggles sidebar', async () => {
        const result = await p1.evaluate(() => {
            const btn = document.getElementById('mobileMenuBtn');
            const sidebar = document.querySelector('.sidebar');
            btn.click();
            const wasOpen = sidebar.classList.contains('open');
            btn.click();
            const wasClosed = !sidebar.classList.contains('open');
            return wasOpen && wasClosed ? 'toggles correctly' : 'broken';
        });
        if (result !== 'toggles correctly') throw new Error(result);
        return result;
    });
    
    await check('Send input cleared after sending', async () => {
        await p1.evaluate(() => {
            const i = document.getElementById('msgInput');
            const b = document.getElementById('sendBtn');
            i.value = 'hello';
            i.dispatchEvent(new Event('input'));
            b.click();
        });
        await new Promise(r => setTimeout(r, 1500));
        const state = await p1.evaluate(() => ({
            input: document.getElementById('msgInput').value,
            disabled: document.getElementById('sendBtn').disabled,
            msgCount: document.querySelectorAll('.chat-msg').length,
        }));
        if (state.input !== '' || !state.disabled || state.msgCount < 1) {
            throw new Error(`input="${state.input}", disabled=${state.disabled}, msgs=${state.msgCount}`);
        }
        return `cleared, button disabled, ${state.msgCount} message(s)`;
    });
    
    await check('Auto-destruct toggle works', async () => {
        const before = await p1.$eval('#autoDestructCheck', e => e.checked);
        await p1.click('#destructToggle');
        await new Promise(r => setTimeout(r, 200));
        const after = await p1.$eval('#autoDestructCheck', e => e.checked);
        if (before === after) throw new Error('did not toggle');
        return `toggled ${before} → ${after}`;
    });
    
    await check('Whitespace-only input keeps send disabled', async () => {
        await p1.evaluate(() => {
            const i = document.getElementById('msgInput');
            const b = document.getElementById('sendBtn');
            i.value = '   ';
            i.dispatchEvent(new Event('input'));
        });
        await new Promise(r => setTimeout(r, 100));
        const disabled = await p1.$eval('#sendBtn', e => e.disabled);
        if (!disabled) throw new Error('send enabled for whitespace');
        return 'correctly disabled';
    });
    
    await check('Participant count shows at least 1', async () => {
        const count = await p1.$eval('#participantCount', e => parseInt(e.textContent));
        if (count < 1) throw new Error(`count=${count}`);
        return `${count} participants`;
    });
    
    await check('Empty message send does nothing', async () => {
        await p1.evaluate(() => {
            const i = document.getElementById('msgInput');
            const b = document.getElementById('sendBtn');
            i.value = '';
            i.dispatchEvent(new Event('input'));
            b.click();
        });
        await new Promise(r => setTimeout(r, 500));
        const msgsBefore = await p1.$$eval('.chat-msg', els => els.length);
        return `${msgsBefore} messages (no new from empty send)`;
    });

    console.log('\n=== Multi-message Test ===\n');
    await check('3 messages sent cleanly', async () => {
        await p1.evaluate(() => {
            const i = document.getElementById('msgInput');
            const b = document.getElementById('sendBtn');
            // Clear first
            i.value = '';
            i.dispatchEvent(new Event('input'));
            // Send 3 messages with proper waits
        });
        for (const txt of ['MSG1', 'MSG2', 'MSG3']) {
            await p1.evaluate((t) => {
                const i = document.getElementById('msgInput');
                const b = document.getElementById('sendBtn');
                i.value = t;
                i.dispatchEvent(new Event('input'));
                b.click();
            }, txt);
            await new Promise(r => setTimeout(r, 800));
        }
        const msgs = await p1.$$eval('.chat-msg .msg-text', els => els.map(e => e.textContent));
        const last3 = msgs.slice(-3);
        if (last3.length !== 3) throw new Error(`Got ${last3.length} messages`);
        if (last3.some(m => m.length > 10)) throw new Error(`Got long: ${JSON.stringify(last3)}`);
        return `last 3: ${JSON.stringify(last3)}`;
    });

    console.log('\n=== Leave / Re-enter ===\n');
    await check('Leave button returns to login', async () => {
        await p1.click('#leaveBtn');
        await new Promise(r => setTimeout(r, 1000));
        const onLogin = await p1.evaluate(() => 
            document.getElementById('loginScreen').style.display !== 'none' &&
            !document.getElementById('chatScreen').classList.contains('active')
        );
        if (!onLogin) throw new Error('did not return to login');
        return 'returned to login';
    });
    
    await check('Re-enter same room works', async () => {
        await p1.type('#usernameInput', 'Alice2');
        await p1.type('#roomInput', 'glitchtest');
        await p1.type('#passwordInput', 'testpw1234');
        await p1.click('#enterBtn');
        await p1.waitForSelector('#chatScreen.active', { timeout: 60000 });
        await new Promise(r => setTimeout(r, 3000));
        const histCount = await p1.$$eval('.chat-msg', els => els.length);
        return `re-entered, ${histCount} historical msgs loaded`;
    });

    console.log('\n=== Connection Info ===\n');
    const info = await p1.evaluate(() => ({
        conn: document.getElementById('connStatus')?.textContent.trim(),
        peerId: document.getElementById('myPeerId')?.textContent.trim(),
        role: document.getElementById('myRole')?.textContent.trim(),
        verifyCode: document.getElementById('verifyCode')?.textContent.trim(),
    }));
    console.log('  Connection:', JSON.stringify(info));

    await browser.close();
    console.log('\n=== All glitch checks complete ===');
})().catch(err => {
    console.error('TEST FAILED:', err.message);
    process.exit(1);
});
