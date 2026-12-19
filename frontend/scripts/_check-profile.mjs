import { chromium } from 'playwright-core'
const base='http://127.0.0.1:5173', backend='http://127.0.0.1:8080'
const res=await fetch(backend+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'aiengineer',password:'admin123'})})
const payload=await res.json(); const {token,user}=payload.data
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const ctx=await browser.newContext({viewport:{width:1440,height:900}}); const page=await ctx.newPage()
await page.goto(base+'/',{waitUntil:'domcontentloaded'})
await page.evaluate(({token,user})=>{localStorage.setItem('disasterguard_token',token);localStorage.setItem('disasterguard_user',JSON.stringify(user));localStorage.setItem('disasterguard_theme','dark')},{token,user})
await page.goto(base+'/dashboard/profile',{waitUntil:'domcontentloaded'}); await page.waitForTimeout(1500)
await page.locator('.pf-nav').getByRole('button',{name:'通知偏好'}).click(); await page.waitForTimeout(1500)
console.log('pref save disabled:', await page.locator('.pref .primary').isDisabled())
await page.locator('.pf-nav').getByRole('button',{name:'显示设置'}).click(); await page.waitForTimeout(1200)
console.log('theme save disabled:', await page.locator('.theme-lang .primary').isDisabled())
await browser.close()
