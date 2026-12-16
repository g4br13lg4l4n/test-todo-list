import { useQuery } from '@tanstack/react-query'
import { ApiRequestError, errorCode } from '../../api/errors'
import { useApi } from '../auth/api-context'

export const ME_QUERY_KEY = ['me'] as const

/** `getMe` (RF-02): nombre y correo del usuario. Una respuesta sin `name` o `email` no vacíos es un error. */
export function useMe() {
  const api = useApi()
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const { data, error, response } = await api.GET('/me', { signal })
      if (!data) throw new ApiRequestError(response.status, errorCode(error))
      if (!data.name || !data.email) throw new ApiRequestError(response.status, undefined)
      return data
    },
  })
}
