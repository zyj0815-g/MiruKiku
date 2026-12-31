import { useCallback } from 'react';
import { api } from '../api/bridge';
import type { ReaderSession } from '../components/ComicReaderModal';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { WorkSummary } from '../types';
import { getSiblingEntriesByKind } from '../utils/format';
import type { Notify } from './useToasts';

export function useQuickPlayback(
  handleOpenWork: (work: WorkSummary) => void,
  setReaderSession: (reader: ReaderSession) => void,
  pushToast: Notify,
) {
  const { playTrack } = useAudioPlayer();
  const handleQuickAction = useCallback(
    async (work: WorkSummary) => {
      if (work.isCloudOnly && work.workCode) {
        handleOpenWork(work);
        return;
      }
      try {
        const detail = await api.getWorkDetail(work.id);
        const audios = detail.files.filter(
          (f) => !f.isDir && f.kind === 'audio',
        );
        const pdfs = detail.files.filter((f) => !f.isDir && f.kind === 'pdf');
        const imgs = detail.files.filter((f) => !f.isDir && f.kind === 'image');

        const preferReader =
          work.workType === 'comic' && (pdfs.length > 0 || imgs.length > 0);
        if (!preferReader && audios.length > 0) {
          const resumeTrack =
            audios.find((f) => f.id === detail.lastTrackId) || audios[0];
          const queue = getSiblingEntriesByKind(
            detail.files,
            resumeTrack,
            'audio',
          );
          playTrack(
            detail,
            resumeTrack,
            queue,
            resumeTrack.id === detail.lastTrackId
              ? detail.lastPositionSec
              : resumeTrack.lastPosition,
          );
          return;
        }

        if (pdfs.length > 0) {
          setReaderSession({ mode: 'pdf', work: detail, pdfEntry: pdfs[0] });
          return;
        }
        if (imgs.length > 0) {
          setReaderSession({
            mode: 'images',
            work: detail,
            images: imgs,
            startIndex: 0,
          });
          return;
        }

        handleOpenWork(work);
      } catch (e) {
        pushToast(String(e), 'error');
      }
    },
    [handleOpenWork, playTrack, pushToast, setReaderSession],
  );

  // Idle floating capsule Play button resumes most recently played audio work
  const handleResumeLastAudio = useCallback(async () => {
    try {
      const recentResp = await api.listWorks({
        onlyRecent: true,
        workType: 'audio',
        sourceType: 'local_only',
        sortBy: 'last_played_at',
        sortDir: 'desc',
        limit: 1,
      });
      let target = recentResp.items[0];
      if (!target) {
        const anyAudio = await api.listWorks({
          workType: 'audio',
          sourceType: 'local_only',
          sortBy: 'created_at',
          sortDir: 'desc',
          limit: 1,
        });
        target = anyAudio.items[0];
      }
      if (!target) {
        pushToast(
          '暂无可播放的音声作品，请先添加本地目录或登录 DLsite',
          'info',
        );
        return;
      }
      await handleQuickAction(target);
    } catch (e) {
      pushToast(`续播失败：${String(e)}`, 'error');
    }
  }, [handleQuickAction, pushToast]);

  return { handleQuickAction, handleResumeLastAudio };
}
