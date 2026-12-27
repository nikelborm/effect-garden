import { withYak } from '@yak/react/withYak'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactCompiler: true,
  typedRoutes: true,
  poweredByHeader: false,
}

export default withYak(nextConfig)
