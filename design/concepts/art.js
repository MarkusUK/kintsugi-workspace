// Reproducible, inline woodblock illustrations. No remote fonts or assets.
const art = (() => {
  let seed = 73
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const repeat = (n, fn) => Array.from({length:n}, (_,i) => fn(i)).join('')
  const f = n => Math.round(n * 10) / 10
  const path = (d,c,attr='') => `<path d="${d}" fill="${c}" ${attr}/>`
  const line = (d,c,w=1) => path(d,'none',`stroke="${c}" stroke-width="${w}"`)
  const circle = (x,y,r,c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`
  const group = (x,y,s,body) => `<g transform="translate(${x} ${y}) scale(${s})">${body}</g>`
  const grad = (id,a,b) => `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
  const rect = (c) => `<rect width="100%" height="100%" fill="${c}"/>`
  const svg = (w,h,body) => `<svg class="art" aria-hidden="true" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMaxYMid slice">${body}</svg>`
  const gold = '#e3b468'
  function ridge(y,amp,c,edge) {
    const offset = random()*10
    let d=''
    for(let i=0;i<=1200;i+=3) {
      const height = Math.sin(i/62+offset)*.48+Math.sin(i/29)*.16+Math.sin(i/127+offset)+random()*.13
      d+=`${i?'L':'M'}${i} ${f(y+height*amp)}`
    }
    return path(d+'V260H0Z',c)+(edge?line(d,edge,.8):'')
  }
  function pine(c, glint) {
    const branch = path('M8 1Q-22 -31 -18 -55Q-14 -64 -65 -88L-95 -130L-62 -94Q-27 -83 -15 -70L-30 -111L-70 -145L-24 -114L-4 -149L-15 -177L1 -150L-22 -103L-6 -73L30 -91L55 -140L56 -124L34 -86L-10 -57Q-14 -34 26 5Z',c)
    const boughs = [[-12,-178,35],[-53,-144,42],[14,-150,27],[55,-129,38],[-96,-126,34],[-63,-109,27],[25,-105,30],[-90,-85,50],[64,-94,33]]
    return branch + boughs.map(([x,y,r])=>group(x,y,1,
      line('M0 0L'+(-x*.47)+' 15',c,3)+repeat(50,()=>{
        const a=(random()-.5)*2
        const xx=f(a*r), yy=f(12*a*a+random()*10-10)
        return circle(xx,yy,f(2+random()*5),c)+line(`M${xx} ${yy-3}l-4 -4`,glint,.6)
      }))).join('')
  }
  function pagoda() {
    const black='#141313'
    return line('M0 -190V-100',black,2)+repeat(6,i=>circle(0,-181+i*4,2.6,black))+
      repeat(5,i=>group(0,-160+i*31,.63+i*.095,
        path('M-22 22H22V56H-22Z',black)+repeat(7,j=>path(`M${j*6-19} 28h3v7h-3Z`,j%3?gold:'#624b32'))+
        path('M0 -6Q30 20 55 14L38 24L33 28H-33L-38 24L-55 14Q-30 20 0 -6',black)+
        line('M-54 14Q-30 20 0 -6Q30 20 54 14','#a07b49',1.2)+line('M-31 36H31',black,3)))
  }
  function torii() {
    return path('M-65 -112Q0 -104 65 -112L60 -102H-60ZM-54 -100H54V-95H-54ZM-51 -80H51V-74H-51ZM-40 -99L-46 0H-35L-31 -99M40 -99L46 0H35L31 -99M-5 -98H5V-79H-5','#190f13')+line('M-65 -112Q0 -104 65 -112','#ffc37e',1)
  }
  function panorama(red=false) {
    const p=red?'red':'kin', black=red?'#1b1116':'#121212'
    const sun=red?'#ffb16b':'#efc376'
    const sky=grad(p+'sky',red?'#3f212c':'#201e20',red?'#e35739':'#94754d')
    const background=`<defs>${sky}${grad(p+'peak','#222127','#645445')}${grad(p+'sun',sun,red?'#ff6841':'#bb7734')}</defs>`
    const hazes=repeat(42,()=>line(`M${f(random()*1200)} ${f(50+random()*136)}h${f(12+random()*148)}`,'#ffe2a333',random()*1.2))
    const fuji=group(735,43,1,
      path('M-310 160Q-122 106 -26 2L-15 0L-6 3L4 0L12 2L24 1Q121 99 305 160Z',`url(#${p}peak)`)+
      path('M-153 100Q-66 47 -26 2L-15 0L-6 3L4 0L12 2L24 1Q73 50 147 91L81 59L34 24L60 53L19 28L43 75L4 25L-5 37L-3 17L-59 79L-31 31L-81 71L-60 46Z','#ceb286')+
      repeat(62,()=>{const x=random()*210-105,y=Math.abs(x)*.74+random()*38+4
        return line(`M${f(x)} ${f(y)}l${f(x*.56)} ${f(random()*22+20)}`,'#e9c28250',random()*1.4)})
    )
    const birds=repeat(8,i=>group(520+(i%4)*29+i*9,39+Math.sin(i)*14+i*3,.45+random()*.65,
      path('M-11 -5Q-5 -6 0 -1Q3 -7 11 -7Q4 -5 0 2Q-6 -4 -11 -5','#17161a')))
    const trees=repeat(106,i=>{
      const x=871+i*3.2,y=202-(x-880)*.28+random()*23
      return group(f(x),f(y),f(random()*.53+.24),path('M0 -56L-8 -32L-4 -34L-12 -19L-7 -21L-16 0H16L7 -21L12 -19L4 -34L8 -32Z',black))
    })
    return svg(1200,220,background+rect(`url(#${p}sky)`)+circle(865,96,69,`url(#${p}sun)`)+hazes+birds+
      ridge(150,25,red?'#914134':'#8e724e')+(red?'':fuji)+
      ridge(174,26,red?'#662b29':'#584732','#ba9056')+ridge(192,20,red?'#442027':'#37302b')+
      (red?group(866,195,1.32,torii()):group(1008,176,.81,pagoda()))+trees+
      path('M1200 108Q1080 124 1014 162Q963 162 860 213L814 230H1200Z',black)+
      group(1181,187,1.07,pine(black,'#ac8351'))+group(500,242,.5,pine(black,'#947141'))+
      ridge(228,18,black)+
      line('M1200 113l-29 13 -18 -1 -31 18 -35 8 -9 12 -14 1 -27 25 -9 1 -26 30M1087 151l6 20 19 9 3 16 30 24M1037 189l-39 2 -15 -6 -42 16 -48 4 -26 15',gold,1.6)+
      line('M1153 125l-28 -15 -19 -4 -8 -10M1115 196l-23 17 -19 7M998 191l-26 15 -20 1 -18 14',gold,.7))
  }
  function blossom() {
    return svg(640,210,circle(398,104,83,'#c34931')+
      path('M660 -12Q578 57 490 56L409 109L300 139L417 95L466 54L397 44L340 11L403 39L486 46Q564 40 630 -9ZM564 26Q555 108 457 171L435 206L448 169Q536 106 551 32M397 101L318 94L257 55L322 90L414 91','#392f29')+
      repeat(79,i=>{
        const a=i*2.4, r=random()*46
        const [x,y]=[[555,46],[401,51],[453,151],[307,87],[501,100],[364,118],[245,57],[591,17]][i%8]
        return group(f(x+Math.sin(a)*r),f(y+Math.cos(a)*r),f(.32+random()*.85),
          repeat(5,k=>circle(f(Math.sin(k*1.257)*6),f(Math.cos(k*1.257)*6),5.2,i%3?'#f4c6af':'#ffefce'))+circle(0,0,2,'#ab6436'))
      }))
  }
  const garden=svg(340,260,circle(188,102,81,'#c7b77c')+ridge(153,24,'#849579')+ridge(180,29,'#617963')+
    group(182,226,1.06,pine('#213b31','#b8be7d'))+ridge(232,22,'#213b31')+line('M30 215l50 4 34 22 46 -4 28 23m-74 -19 -9 19','#e3b468',2))
  const waves=svg(320,128,`<defs><pattern id="shells" width="56" height="28" patternUnits="userSpaceOnUse">${[[28,28],[0,42],[56,42]].map(([x,y])=>group(x,y,1,repeat(6,i=>path(`M-${28-i*5} 0a${28-i*5} ${28-i*5} 0 0 1 ${56-i*10} 0`,'var(--panel)','stroke="currentColor" stroke-width="1"')))).join('')}</pattern></defs>`+rect('url(#shells)'))
  return {kin:panorama(),shu:panorama(true),paper:blossom(),garden,waves}
})()
