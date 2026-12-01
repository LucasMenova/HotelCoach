-- Rodapé comum: imprime ✓/✗ e a contagem, desfaz tudo.
SELECT CASE WHEN ok THEN '✓' ELSE '✗' END || ' [' || area || '] ' || name || ' — ' || detail
       || CASE WHEN NOT ok AND sev IS NOT NULL THEN ' {' || sev || '}' ELSE '' END
  FROM qa_results ORDER BY n;
SELECT 'QA_CHECK total=' || count(*) || ' fail=' || count(*) FILTER (WHERE NOT ok) FROM qa_results;
ROLLBACK;
