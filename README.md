# InstaTimeline

Extensão para navegadores Chromium (Chrome, Edge, Brave) que adiciona uma **timeline interativa**, **áudio automático** e **botão de download (com áudio)** exclusivamente no **Instagram** (`instagram.com`).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://raw.githubusercontent.com/andreyquerino/insta-timeline/refs/heads/main/midias/popup.png" alt="Descrição da imagem" width="100%" />
    </td>
    <td align="center" width="50%">
      <video src="https://raw.githubusercontent.com/andreyquerino/insta-timeline/midias/video.mp4" controls width="100%"></video>
    </td>
  </tr>
</table>

---

## Funcionalidades

- **Timeline interativa em vídeos e Reels:** clique ou arraste a barra de progresso para ir para qualquer momento do vídeo, sem disparar pause ou like acidental.
- **Indicador de tempo:** exibe tempo atual e duração total (`0:00 / 0:00`) ao passar o mouse ou arrastar a barra.
- **Áudio ativado automaticamente:** inicia vídeos e áudios com o som ligado por padrão.
- **Download de mídias:** botão de download no canto superior direito de vídeos, Reels (com áudio) e imagens do feed/posts.
- **Popup de configurações:** ative ou desative individualmente a timeline, o contador de tempo, o áudio automático e o botão de download em tempo real.
- **Restrita ao Instagram:** roda apenas em `https://www.instagram.com/*` e `https://instagram.com/*`.

---

## Instalação (Modo Desenvolvedor)

1. Baixe ou clone este repositório.
2. Abra `chrome://extensions` (ou `edge://extensions` / `brave://extensions`).
3. Ative o **Modo do desenvolvedor** (*Developer mode*) no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*).
5. Selecione a pasta raiz do projeto (`insta-timeline`).

---

## Estrutura do Projeto

```text
insta-timeline/
├── manifest.json     # Configuração Manifest V3 (permissões e content scripts)
├── page_hook.js      # Hook no contexto da página (MAIN) para resolver URLs completas de vídeo
├── content.js        # Overlay da timeline, desmute automático e botão de download
├── background.js     # Service worker responsável pelos downloads via chrome.downloads
├── styles.css        # Estilos da timeline e do botão de download
├── popup.html        # Interface do popup de configurações
├── popup.js          # Lógica e persistência das opções (chrome.storage.sync)
└── icons/            # Ícones da extensão (16x16, 48x48, 128x128)
```

---

## Permissões e Privacidade

- `storage`: salva suas preferências do popup localmente/sincronizadas no navegador.
- `downloads`: permite baixar imagens e vídeos diretamente para a sua pasta de Downloads.
- `host_permissions` (`instagram.com`, `*.cdninstagram.com`, `*.fbcdn.net`): necessárias para atuar apenas no Instagram e baixar as mídias hospedadas na CDN oficial.
- A extensão **não** coleta dados, **não** possui telemetria e **não** envia informações para servidores externos.

---

## Licença

Uso livre para fins pessoais e estudo. Sinta-se à vontade para adaptar e compartilhar.