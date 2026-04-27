-- Migration 043: permite source_service='chat' em event_log.
--
-- Bug: chat_send_message (mig 041) emite event_log com source_service='chat'
-- mas o CHECK constraint da migration 006 só aceitava
-- ('identity', 'finance-intel', 'operations', 'wellness', 'platform').
-- Resultado: chat_send_message sempre falhava com CHECK violation 23514
-- → frontend mostrava "Não foi possível enviar".
--
-- Fix: adicionar 'chat' à lista de services aceitos. Faz sentido — o chat
-- vai ser um service de domínio próprio com eventos como chat.message_sent,
-- chat.thread_created, chat.read, etc.

BEGIN;

ALTER TABLE event_log DROP CONSTRAINT IF EXISTS event_log_source_service_check;

ALTER TABLE event_log ADD CONSTRAINT event_log_source_service_check
CHECK (source_service IN ('identity', 'finance-intel', 'operations', 'wellness', 'platform', 'chat'));

COMMIT;
