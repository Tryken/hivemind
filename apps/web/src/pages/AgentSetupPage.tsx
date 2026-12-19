import { useParams } from 'react-router-dom';
import { PageContainer } from '../components/PageContainer';
import { AgentSetupChat } from '../components/AgentSetupChat';

/** HIVE-215: /agents/:id/einrichtung */
export function AgentSetupPage() {
  const { id = '' } = useParams();
  return (
    <PageContainer width="wide">
      <h1 className="display m-0">Einrichtung</h1>
      <AgentSetupChat agentId={id} />
    </PageContainer>
  );
}
