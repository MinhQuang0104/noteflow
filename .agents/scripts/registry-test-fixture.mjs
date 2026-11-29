import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createV4Fixture } from './v4-architecture-fixture.mjs'

// Registry tests opt into scope declarations. The default architecture fixture
// remains byte-for-byte unchanged for no-registry compatibility coverage.
export function createRegistryFixture(options = {}) {
  const f = createV4Fixture(options)
  writeFileSync(f.paths.plan, readFileSync(f.paths.plan, 'utf8').replace('    depends_on: []',
    '    depends_on: []\n    scope:\n      paths: [src/fixture.txt]'))
  const branchingPath = path.join(f.root, '.agents/config/branching.json')
  mkdirSync(path.dirname(branchingPath), { recursive: true })
  writeFileSync(branchingPath, JSON.stringify({
    schema: 'branching-v1',
    integrationBranch: 'develop',
    candidateBranch: 'main',
    releaseBranch: 'prod',
    storyPrefix: 'feature/story-',
    legacyStoryPrefixes: ['MinhQuang0104/story-'],
    workPrefixes: ['feature/', 'docs/', 'chore/', 'arch/', 'fix/'],
    hotfixPrefix: 'hotfix/'
  }, null, 2))
  f.git(['add', '--', '_bmad-output/implementation-artifacts/story-9-1-plan.md', '.agents/config/branching.json'])
  f.git(['commit', '-m', 'test fixture: declare registry scope'])
  f.git(['branch', 'develop'])
  return f
}
