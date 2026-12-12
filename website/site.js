function formatSize(bytes) {
  if (!bytes) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

async function loadDownloads() {
  const grid = document.getElementById('downloadsGrid');
  if (!grid) return;
  try {
    const res = await fetch('/api/downloads');
    if (!res.ok) return;
    const { files = [] } = await res.json();
    if (!files.length) return;

    const cards = files.map((f) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.textAlign = 'left';

      const title = document.createElement('h3');
      title.textContent = f.kind === 'host'
        ? 'Host Agent Installer'
        : (f.kind === 'client' ? 'Desktop Client Installer' : f.name);

      const desc = document.createElement('p');
      desc.style.marginBottom = '18px';
      desc.textContent = `${f.name} · ${formatSize(f.size)}`;

      const link = document.createElement('a');
      link.href = f.url;
      link.className = f.kind === 'host' ? 'btn btn-primary' : 'btn btn-secondary';
      link.style.width = '100%';
      link.style.justifyContent = 'center';
      link.textContent = `Download (${formatSize(f.size)})`;

      card.append(title, desc, link);
      return card;
    });

    grid.prepend(...cards);
  } catch {
    // Keep static self-host instructions when API is not reachable
  }
}

window.addEventListener('DOMContentLoaded', loadDownloads);
