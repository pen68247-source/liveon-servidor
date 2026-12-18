# LiveOn

Servidor real + interface web/mobile para acompanhar comentários, curtidas, espectadores e presentes de lives do TikTok.

## Como colocar no ar (GitHub + Render)
1. Envie os arquivos desta pasta para um repositório no **GitHub**.
2. No **Render.com**, clique em **New Web Service** e conecte seu repositório.
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Quando terminar, você terá o link `https://seu-app.onrender.com`.

## Sobre o Login com Google
O botão **Entrar** no topo está pronto visualmente. Para autenticar contas Google de verdade, crie um projeto grátis no **Firebase Authentication** (ou Google Cloud Console), ative o provedor Google e conecte o `CLIENT_ID` no `public/index.html`. Isso salva o perfil no LiveOn (não substitui o arroba da live).

## Sobre a Janela Flutuante no Android
Dentro do navegador/APK gerado via PWABuilder, a janela flutuante funciona sobre a tela do próprio app (com a casinha vermelha e o controle de transparência). Para flutuar **por cima de outros apps** (como PRISM Live Studio ou a tela inicial do Android), o Android exige a permissão nativa `SYSTEM_ALERT_WINDOW`, que precisa ser criada em um projeto Android Studio (Kotlin/Java).
