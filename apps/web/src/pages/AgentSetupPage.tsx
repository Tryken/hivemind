import { useParams } from 'react-router-dom';
import { AgentSetupChat } from '../components/AgentSetupChat';

/** HIVE-215: /agents/:id/einrichtung */
export function AgentSetupPage() {
  const { id = '' } = useParams();
  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-4 px-6 py-8">
      <h1 className="display m-0">Einrichtung</h1>
      <AgentSetupChat agentId={id} />
    </div>
  );
}
