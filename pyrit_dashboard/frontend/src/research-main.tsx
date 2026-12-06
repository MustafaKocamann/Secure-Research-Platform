import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ResearchApp } from './ResearchApp'
import { ResearchApiError } from './research-data'
import './styles.css'
import './research.css'

const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => failureCount < 1 && (
        !(error instanceof ResearchApiError) || error.status === null || error.status >= 500
      ),
      refetchOnWindowFocus: false,
    },
    mutations: { gcTime: 0 },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ResearchApp />
    </QueryClientProvider>
  </StrictMode>,
)
