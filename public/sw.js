self.addEventListener('push',e=>{const d=e.data?e.data.json():{};e.waitUntil(self.registration.showNotification(d.title||'Aste eBay',{body:d.body,icon:'/icon-192.png',badge:'/icon-192.png',tag:d.tag||'aste',renotify:true,data:{url:d.url||'/'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.openWindow(e.notification.data.url))});
self.addEventListener('fetch',()=>{});
