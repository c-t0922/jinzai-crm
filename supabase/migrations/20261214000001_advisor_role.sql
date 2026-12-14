-- P1-AUTH-07 最高顧問責任者（閲覧のみ）のロールを追加する（2026-12-14 社長依頼）
-- enum への値追加は、同じトランザクション内でその値を使えないため単独のファイルにする。
alter type app_role add value if not exists 'advisor' after 'executive';
