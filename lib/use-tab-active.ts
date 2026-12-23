import { useNavigationState } from 'expo-router/react-navigation'

export function useTabActive(name: string): boolean {
  return useNavigationState(state => state.routes[state.index]?.name === name)
}
