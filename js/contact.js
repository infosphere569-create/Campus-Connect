import { toast } from './utils.js';
import { currentUser, currentProfile } from './auth.js';

let isSubmitting = false;

export function initContactForm() {
  const form = document.getElementById('contactForm');
  if (!form) return;

  const nameInput = document.getElementById('contactName');
  const emailInput = document.getElementById('contactEmail');
  const messageInput = document.getElementById('contactMessage');
  const charHint = document.getElementById('messageCharCount');

  if (nameInput && !nameInput.value) {
    if (currentProfile?.displayName) nameInput.value = currentProfile.displayName;
    else if (currentUser?.displayName) nameInput.value = currentUser.displayName;
  }

  if (emailInput && !emailInput.value) {
    if (currentUser?.email) emailInput.value = currentUser.email;
  }

  if (messageInput && charHint && !messageInput.dataset.counterAttached) {
    messageInput.dataset.counterAttached = 'true';
    const updateCount = () => {
      const len = messageInput.value.trim().length;
      if (len >= 10) {
        charHint.innerHTML = `<span style="color:var(--success)">${len} characters (meets min. 10)</span>`;
      } else {
        charHint.innerHTML = `<span style="color:var(--muted)">${len} / 10 min characters</span>`;
      }
    };
    messageInput.addEventListener('input', updateCount);
    updateCount();
  }
}

export async function handleContactSubmit(form) {
  if (isSubmitting) return;

  const submitBtn = document.getElementById('contactSubmitBtn') || form.querySelector('button[type="submit"]');
  const nameInput = document.getElementById('contactName');
  const emailInput = document.getElementById('contactEmail');
  const categorySelect = document.getElementById('contactCategory');
  const messageInput = document.getElementById('contactMessage');

  const name = nameInput ? nameInput.value.trim() : '';
  const email = emailInput ? emailInput.value.trim() : '';
  const category = categorySelect ? categorySelect.value : '';
  const message = messageInput ? messageInput.value.trim() : '';

  if (!name) {
    toast('Please enter your full name.', 'warning');
    nameInput?.focus();
    return;
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || !emailRegex.test(email)) {
    toast('Please enter a valid student email address.', 'warning');
    emailInput?.focus();
    return;
  }

  if (!category) {
    toast('Please select a subject / category.', 'warning');
    categorySelect?.focus();
    return;
  }

  if (!message || message.length < 10) {
    toast('Please enter a message of at least 10 characters.', 'warning');
    messageInput?.focus();
    return;
  }

  isSubmitting = true;
  let originalBtnHtml = '';
  if (submitBtn) {
    originalBtnHtml = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="btn-spinner"></span> Sending…';
  }

  const supportEmail = 'support@campusconnectone.online';
  const payload = {
    name,
    email,
    category,
    message,
    _replyto: email,
    _subject: `[Campus Connect One · ${category}] ${name}`,
    _template: 'table',
    _captcha: 'false'
  };

  try {
    const res = await fetch(`https://formsubmit.co/ajax/${supportEmail}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    const ok = res.ok && (data?.success === true || data?.success === 'true' || data?.message);
    if (!ok) {
      throw new Error(data?.message || 'Unable to send message right now. Please try again.');
    }

    form.style.transform = 'scale(0.95)';
    form.style.opacity = '0';
    form.style.transition = 'all 0.3s ease';
    form.style.pointerEvents = 'none';

    setTimeout(() => {
      const container = document.getElementById('contactFormContainer') || form.parentElement;
      container.innerHTML = `
        <div class="card contact-success-box" style="background: color-mix(in srgb, var(--success) 12%, var(--surface)); border: 2px solid var(--success); border-radius: 20px; padding: 32px; text-align: center;">
          <div style="width: 64px; height: 64px; border-radius: 50%; background: var(--success); color: white; display: grid; place-items: center; margin: 0 auto 16px;">
            <i data-lucide="check" style="width:32px;height:32px"></i>
          </div>
          <h2 style="color: var(--text); margin: 0 0 8px;">Message sent</h2>
          <p style="color: var(--muted); max-width: 460px; margin: 0 auto 20px;">
            Your message has been forwarded to <strong>${supportEmail}</strong>. Our team will reply to your email shortly.
          </p>
          <div class="toolbar" style="justify-content: center;">
            <a href="home.html" class="btn primary">Return to Home</a>
            <button type="button" class="btn ghost" onclick="location.reload()">Send another message</button>
          </div>
        </div>
      `;
      window.lucide?.createIcons({ root: container });
    }, 300);
  } catch (err) {
    console.error('[Contact] Submission error:', err);
    toast(err?.message || `Unable to send message right now. Please email ${supportEmail} directly.`, 'error');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnHtml;
    }
  } finally {
    isSubmitting = false;
  }
}

document.addEventListener('submit', (e) => {
  const form = e.target.closest('#contactForm');
  if (form) {
    e.preventDefault();
    handleContactSubmit(form);
  }
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initContactForm);
} else {
  initContactForm();
}
