// 校园万事达 - 前端脚本
// Canvas 粒子 + Socket.IO 通知

(function () {
  // ==================== Canvas 粒子背景 ====================
  const canvas = document.getElementById('particle-canvas');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    let particles = [];
    let animFrame;
    let mouseX = -1000;
    let mouseY = -1000;

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize);

    // 粒子类
    class Particle {
      constructor() {
        this.reset();
      }
      reset() {
        this.x = Math.random() * canvas.width;
        this.y = Math.random() * canvas.height;
        this.vx = (Math.random() - 0.5) * 0.4;
        this.vy = (Math.random() - 0.5) * 0.4;
        this.size = Math.random() * 1.5 + 0.5;
        this.opacity = Math.random() * 0.18 + 0.03;
      }
      update() {
        this.x += this.vx;
        this.y += this.vy;

        // 鼠标交互 - 轻微吸引
        const dx = mouseX - this.x;
        const dy = mouseY - this.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 120) {
          const force = (120 - dist) / 120 * 0.015;
          this.vx += dx * force;
          this.vy += dy * force;
        }

        // 速度衰减
        this.vx *= 0.999;
        this.vy *= 0.999;

        // 边界回弹
        if (this.x < 0 || this.x > canvas.width) this.vx *= -1;
        if (this.y < 0 || this.y > canvas.height) this.vy *= -1;
      }
      draw(ctx) {
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(37, 99, 235, ${this.opacity})`;
        ctx.fill();
      }
    }

    // 初始化 60 个粒子
    for (let i = 0; i < 60; i++) {
      particles.push(new Particle());
    }

    // 连线阈值
    const CONNECT_DIST = 110;

    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // 更新并绘制粒子
      for (const p of particles) {
        p.update();
        p.draw(ctx);
      }

      // 绘制连线
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const dx = particles[i].x - particles[j].x;
          const dy = particles[i].y - particles[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < CONNECT_DIST) {
            const alpha = (1 - dist / CONNECT_DIST) * 0.05;
            ctx.beginPath();
            ctx.moveTo(particles[i].x, particles[i].y);
            ctx.lineTo(particles[j].x, particles[j].y);
            ctx.strokeStyle = `rgba(37, 99, 235, ${alpha})`;
            ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      }

      animFrame = requestAnimationFrame(animate);
    }

    animate();

    // 鼠标事件
    document.addEventListener('mousemove', function (e) {
      mouseX = e.clientX;
      mouseY = e.clientY;
    });

    // 窗口大小变化时重建粒子
    window.addEventListener('resize', function () {
      resize();
      particles = [];
      for (let i = 0; i < 60; i++) {
        particles.push(new Particle());
      }
    });
  }

  // ==================== Socket.IO ====================
  const socket = io();

  socket.on('notification', function (data) {
    showToast(data.content);
    const badge = document.getElementById('unread-badge');
    if (badge) {
      badge.style.display = 'inline-flex';
      badge.textContent = parseInt(badge.textContent || '0') + 1;
    }
  });

  socket.on('broadcast', function (data) {
    showToast('[公告] ' + data.content);
  });

  socket.on('connect', function () {
    fetch('/auth/me')
      .then(r => r.json())
      .then(user => {
        if (user && user.id) {
          socket.emit('join', { userId: user.id });
        }
      })
      .catch(() => {});
    updateUnreadCount();
  });

  function updateUnreadCount() {
    fetch('/notifications/unread-count')
      .then(r => r.json())
      .then(data => {
        const badge = document.getElementById('unread-badge');
        if (badge && data.count > 0) {
          badge.style.display = 'inline-flex';
          badge.textContent = data.count;
        }
      })
      .catch(() => {});
  }

  // Toast
  function showToast(message) {
    let toast = document.getElementById('toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'toast';
      toast.style.cssText = `
        position: fixed; top: 24px; right: 24px; z-index: 9999;
        background: rgba(10,22,40,0.92); color: #fff;
        padding: 14px 22px; border-radius: 10px;
        font-size: 0.88rem; font-family: inherit;
        box-shadow: 0 8px 32px rgba(10,22,40,0.2);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255,255,255,0.1);
        transition: opacity 0.35s, transform 0.35s;
        max-width: 380px; transform: translateX(0);
      `;
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(0)';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(20px)';
    }, 4500);
  }
})();