import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ui from '@nuxt/ui/vue-plugin'
import './assets/styles/tailwind.css'
import App from './App.vue'

const app = createApp(App)

app.use(createPinia())
app.use(ui)

app.mount('#app')
