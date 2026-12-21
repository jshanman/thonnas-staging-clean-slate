import { checkDatabaseHealth } from './check-health'
import { GET } from './route'

describe('GET /health', () => {
  it('returns ok when the database ping succeeds', async () => {
    const raw = jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] })
    await expect(checkDatabaseHealth(raw)).resolves.toEqual({
      status: 'ok',
      db: 'up',
      releaseMark: 'feat001-r3',
    })
    expect(raw).toHaveBeenCalledWith('SELECT 1')
  })

  it('rejects when the database ping fails', async () => {
    const raw = jest.fn().mockRejectedValue(new Error('connection refused'))
    await expect(checkDatabaseHealth(raw)).rejects.toThrow('connection refused')
  })

  it('HTTP handler returns 200 { status: ok, db: up } after a successful ping', async () => {
    const raw = jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] })
    const json = jest.fn()
    const status = jest.fn().mockReturnValue({ json })
    const req = {
      scope: {
        resolve: () => ({ raw }),
      },
    }
    await GET(req as never, { status } as never)
    expect(raw).toHaveBeenCalledWith('SELECT 1')
    expect(status).toHaveBeenCalledWith(200)
    expect(json).toHaveBeenCalledWith({ status: 'ok', db: 'up', releaseMark: 'feat001-r3' })
  })
})


