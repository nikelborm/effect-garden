import { withYak } from '@yak/react/withYak'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactCompiler: true,
  experimental: {
    // Every visit to "/" must re-read the OpenCode database instead of
    // reusing a client-router cached copy, so a message sent in a chat
    // minutes ago is already counted on the next visit.
    staleTimes: {
      dynamic: 0,
    },
  },
  typedRoutes: true,
  poweredByHeader: false,
}

export default withYak(nextConfig)
